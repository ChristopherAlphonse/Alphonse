#!/usr/bin/env bun
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { agentName } from "./agent.ts";
import { runBridge } from "./bridge.ts";
import {
  BRIDGE_CALL_TIMEOUT_MS,
  BRIDGE_HOST,
  BRIDGE_PIDFILE,
  BRIDGE_PORT,
  BRIDGE_START_POLLS,
  BRIDGE_START_POLL_MS,
  CURSOR_SETTLE_MS,
  ELEMENT_WAIT_POLLS,
  ELEMENT_WAIT_POLL_MS,
  EXTENSION_CONNECT_POLLS,
  EXTENSION_CONNECT_POLL_MS,
  CHALLENGE_POLLS,
  CHALLENGE_POLL_MS,
  HANDOFF_POLL_MS,
  HANDOFF_TIMEOUT_S,
  NAVIGATION_SETTLE_MS,
  PAIRING_CODE_TTL_MS,
  PAIRING_WAIT_POLL_MS,
  PROTOCOL_VERSION,
  PAGE_LOAD_POLLS,
  PAGE_LOAD_POLL_MS,
  STATE_DIR,
  TOKEN_FILE,
} from "./config.ts";
import { challengeWarning, classifyChallenge, probeFrom, probeScript } from "./challenge.ts";
import type { EventKind } from "./events.ts";
import { field, logFailure, record, refuseElevated, sleep } from "./util.ts";
import * as page from "./page.ts";

const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60_000;
const PAIR_STEPS =
  "Run `browse pair` and enter its code in the extension's options (right-click its icon, Options).";

type Command = (args: string[]) => Promise<unknown>;
type Send = <Result = unknown>(method: string, params?: object) => Promise<Result>;
type Tab = { id: string; title: string; url: string };
type EvalOutcome = {
  result: { value?: unknown };
  exceptionDetails?: { text?: string; exception?: { description?: string } };
};

const EXIT_USAGE = 2;
const EXIT_FAILURE = 1;
const SCREENSHOT_FORMAT = "png";
const MOUSE_STEPS = [
  { type: "mouseMoved", clickCount: 0 },
  { type: "mousePressed", clickCount: 1 },
  { type: "mouseReleased", clickCount: 1 },
] as const;
// Windows virtual-key codes, which is what DevTools expects.
// oxlint-disable no-magic-numbers -- this table is where the numbers get their names
const KEYS: Record<string, { code: string; vk: number; text?: string }> = {
  Enter: { code: "Enter", vk: 13, text: "\r" },
  Tab: { code: "Tab", vk: 9 },
  Escape: { code: "Escape", vk: 27 },
  Backspace: { code: "Backspace", vk: 8 },
  Delete: { code: "Delete", vk: 46 },
  " ": { code: "Space", vk: 32, text: " " },
  ArrowUp: { code: "ArrowUp", vk: 38 },
  ArrowDown: { code: "ArrowDown", vk: 40 },
  ArrowLeft: { code: "ArrowLeft", vk: 37 },
  ArrowRight: { code: "ArrowRight", vk: 39 },
};
// oxlint-enable no-magic-numbers

const USAGE = `usage: browse.ts <command>
  launch                     start the bridge and report whether the extension in your real Chrome is connected
  pair [--revoke]            print a one-time code to enter in the extension's options, and wait until it pairs
  rules                      print the rules the extension is enforcing now
  tabs | open URL | goto TAB URL | close TAB
  handoff TAB MESSAGE [--timeout S]   show MESSAGE, wait until the user clicks the extension icon (default ${HANDOFF_TIMEOUT_S}s)
  text TAB | snapshot TAB | find TAB TEXT      read page; snapshot/find print clickable "@N" refs
  fill TAB SEL|@N VALUE [SEL|@N VALUE ...]     text fields, checkboxes and radios (on/off); prints field names, never values
  click TAB SEL|@N | type TAB SEL|@N TEXT |key TAB KEY | scroll TAB down|up|top|bottom|SEL
  wait TAB SEL|MS | eval TAB JS | resize TAB W H
  body TAB URL-PART          print what the newest request whose URL contains URL-PART returned
  frames TAB | frame-eval TAB FRAME JS   list a page's frames; run JS inside one
  console TAB [REGEX] | network TAB [REGEX] | shot TAB FILE [--overlay]`;

let cachedToken: string | undefined;
const token = () => (cachedToken ??= readFileSync(TOKEN_FILE, "utf8"));
let cachedAgent: string | undefined;
const agent = () => (cachedAgent ??= agentName());

function arg(args: string[], index: number, name: string): string {
  const value = args[index];
  if (value === undefined) {
    throw new Error(`missing ${name}\n${USAGE}`);
  }
  return value;
}

function intArg(args: string[], index: number, name: string): number {
  const value = Number(arg(args, index, name));
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${name} must be a whole number, got "${args[index]}"`);
  }
  return value;
}

async function bridgeCall<Result = unknown>(request: object): Promise<Result> {
  const response = await fetch(`${"http:"}//${BRIDGE_HOST}:${BRIDGE_PORT}/rpc`, {
    method: "POST",
    headers: { authorization: `Bearer ${token()}` },
    body: JSON.stringify(request),
    signal: AbortSignal.timeout(BRIDGE_CALL_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`bridge refused the request (${response.status}): ${await response.text()}`);
  }
  const body = record(await response.json());
  const error = field(body, "error");
  if (typeof error === "string") {
    throw new Error(error);
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the bridge is our own process, and each caller names the shape it expects
  return field(body, "result") as Result;
}

const bridgeReady = () =>
  bridgeCall<{ ext: boolean; keyId?: string | null; version?: number }>({ op: "status" }).then(
    (status) => status,
    () => null,
  );

// The extension keeps a tab attached, so DOM and Runtime object ids survive between the calls of one command.
const session = <Result>(tab: string, run: (send: Send) => Promise<Result>): Promise<Result> =>
  run((method, params = {}) => bridgeCall({ op: "cdp", tab, method, params }));
const cdp = <Result>(tab: string, method: string, params: object = {}) =>
  session(tab, (send) => send<Result>(method, params));

function valueOf(outcome: EvalOutcome): unknown {
  const failure = outcome.exceptionDetails;
  if (failure) {
    throw new Error(failure.exception?.description ?? failure.text ?? "page script failed");
  }
  return outcome.result.value;
}

const evaluateIn = async (send: Send, expression: string): Promise<unknown> =>
  valueOf(
    await send<EvalOutcome>("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    }),
  );
const evaluate = (tab: string, expression: string) =>
  session(tab, (send) => evaluateIn(send, expression));

async function waitLoaded(tab: string): Promise<void> {
  await sleep(NAVIGATION_SETTLE_MS);
  for (let poll = 0; poll < PAGE_LOAD_POLLS; poll++) {
    if ((await evaluate(tab, "document.readyState")) === "complete") {
      return;
    }
    await sleep(PAGE_LOAD_POLL_MS);
  }
  throw new Error(
    `page did not finish loading in ${(PAGE_LOAD_POLLS * PAGE_LOAD_POLL_MS) / MS_PER_SECOND}s`,
  );
}

async function clickIn(send: Send, target: string): Promise<void> {
  const center = record(await evaluateIn(send, page.centerOf(target)));
  const [clickX, clickY] = [field(center, "x"), field(center, "y")];
  if (typeof clickX !== "number" || typeof clickY !== "number") {
    throw new Error(`could not find where to click ${target}`);
  }
  for (const { type, clickCount } of MOUSE_STEPS) {
    await send("Input.dispatchMouseEvent", {
      type,
      // oxlint-disable-next-line id-length -- DevTools names this parameter x
      x: clickX,
      // oxlint-disable-next-line id-length -- DevTools names this parameter y
      y: clickY,
      button: "left",
      clickCount,
    });
  }
}

/** Warns on stderr, so `T=$(browse open URL)` still captures only the tab id. A check that clears by itself is waited out. */
async function warnOnChallenge(tab: string): Promise<void> {
  for (let poll = 1; poll <= CHALLENGE_POLLS; poll++) {
    const challenge = classifyChallenge(probeFrom(await evaluate(tab, probeScript())));
    if (!challenge) {
      return;
    }
    if (challenge.kind !== "automatic" || poll === CHALLENGE_POLLS) {
      console.error(challengeWarning(tab, challenge));
      return;
    }
    await sleep(CHALLENGE_POLL_MS);
  }
}

async function show(tab: string, label: string, target?: string): Promise<void> {
  await evaluate(tab, page.overlay(agent(), label, target)).catch(logFailure("overlay not shown"));
  if (target) {
    await sleep(CURSOR_SETTLE_MS);
  }
}

const eventsFor = (tab: string, kinds: EventKind[], pattern?: string) =>
  bridgeCall<string>({ op: "events", tab, kinds, pattern });

const isAlive = (pidFile: string): boolean => {
  try {
    process.kill(Number(readFileSync(pidFile, "utf8")), 0);
    return true;
  } catch {
    return false;
  }
};

const startInBackground = (command: string) => {
  const [, scriptPath = ""] = process.argv;
  spawn(process.execPath, [scriptPath, command], {
    detached: true,
    stdio: "ignore",
    env: process.env,
  }).unref();
};

async function ensureBridge(): Promise<void> {
  mkdirSync(STATE_DIR, { recursive: true });
  const status = isAlive(BRIDGE_PIDFILE) ? await bridgeReady() : null;
  if (status?.version === PROTOCOL_VERSION) {
    return;
  }
  refuseElevated();
  // Only a process that answered as a bridge is ours to kill: a stale pidfile may name an unrelated process.
  if (status) {
    process.kill(Number(readFileSync(BRIDGE_PIDFILE, "utf8")));
  }
  startInBackground("bridge");
  for (let poll = 0; poll < BRIDGE_START_POLLS; poll++) {
    cachedToken = undefined;
    if ((await bridgeReady())?.version === PROTOCOL_VERSION) {
      return;
    }
    await sleep(BRIDGE_START_POLL_MS);
  }
  throw new Error("the bridge did not start");
}

function offerExtensionSetup(): string {
  const folder = resolve(import.meta.dir, "../extension");
  if (process.platform === "darwin") {
    spawn("open", ["-a", "Google Chrome", `${"chrome:"}//extensions`], { stdio: "ignore" }).unref();
    spawn("pbcopy").stdin.end(folder);
  }
  return `bridge up, but the extension is NOT connected. In your Chrome: turn on Developer mode, Load unpacked, choose ${folder} (copied to the clipboard on macOS; opened the extensions page for you). Do this once.`;
}

const commands: Record<string, Command> = {
  async launch() {
    for (let poll = 0; poll < EXTENSION_CONNECT_POLLS; poll++) {
      const status = await bridgeReady();
      if (status?.ext) {
        return "bridge up, extension connected to your Chrome";
      }
      if (status && !status.keyId) {
        return `bridge up, but no browser is paired with it. ${PAIR_STEPS}`;
      }
      await sleep(EXTENSION_CONNECT_POLL_MS);
    }
    return offerExtensionSetup();
  },
  async pair(args) {
    const [pairFlag] = args;
    if (pairFlag === "--revoke") {
      return bridgeCall({ op: "unpair" });
    }
    const before = (await bridgeReady())?.keyId ?? null;
    const { code } = await bridgeCall<{ code: string }>({ op: "pair" });
    console.log(
      `Pairing code: ${code}\nIn Chrome: right-click the Alphonse bridge icon, choose Options, enter the code and click Connect. It works once, for ${PAIRING_CODE_TTL_MS / MS_PER_MINUTE} minutes.`,
    );
    for (let waited = 0; waited < PAIRING_CODE_TTL_MS; waited += PAIRING_WAIT_POLL_MS) {
      const status = await bridgeReady();
      if (status?.ext && status.keyId && status.keyId !== before) {
        return "paired: the extension and this bridge now trust only each other";
      }
      await sleep(PAIRING_WAIT_POLL_MS);
    }
    throw new Error("the code expired before the extension used it; run `browse pair` again");
  },
  bridge() {
    runBridge();
    return Promise.resolve();
  },
  async rules() {
    const rules = record(await bridgeCall({ op: "rules" }));
    const shown = (value: unknown) => {
      if (Array.isArray(value)) {
        return value.join(", ") || "(none)";
      }
      return value ? "on" : "off";
    };
    return Object.entries(rules)
      .map(([key, value]) => `${key}: ${shown(value)}`)
      .join("\n");
  },
  async tabs() {
    return (await bridgeCall<Tab[]>({ op: "tabs" }))
      .map((tab) => `${tab.id}\t${tab.title}\t${tab.url}`)
      .join("\n");
  },
  async open(args) {
    // A blank tab first, so event logging is attached before the page's own load traffic.
    const { id } = await bridgeCall<{ id: string }>({ op: "open" });
    await cdp(id, "Page.navigate", { url: arg(args, 0, "URL") });
    await waitLoaded(id);
    await warnOnChallenge(id).catch(logFailure("challenge check"));
    await show(id, "Opening page");
    return id;
  },
  async goto(args) {
    const tab = arg(args, 0, "TAB");
    const url = arg(args, 1, "URL");

    const inPage = await evaluate(
      tab,
      `(() => { const u = new URL(${JSON.stringify(url)}, location.href);
        if (!/^https?:$/.test(location.protocol) || u.origin !== location.origin) {
          return false;
        }
        location.href = u.href; return true; })()`,
    ).catch(() => false);
    if (!inPage) {
      await cdp(tab, "Page.navigate", { url });
    }
    await waitLoaded(tab);
    await warnOnChallenge(tab).catch(logFailure("challenge check"));
    await show(tab, "Opening page");
    return "ok";
  },
  async handoff(args) {
    const tab = arg(args, 0, "TAB");
    const message = arg(args, 1, "MESSAGE");
    const timeoutAt = args.indexOf("--timeout");
    const seconds = timeoutAt === -1 ? HANDOFF_TIMEOUT_S : intArg(args, timeoutAt + 1, "--timeout");
    // The card goes up first: once the handoff starts, the agent may not touch the tab.
    await evaluate(tab, page.handoffCard(agent(), message)).catch(logFailure("handoff card"));
    await bridgeCall({ op: "handoff", tab, message });
    const end = async () => {
      await bridgeCall({ op: "handoffEnd", tab });
      await evaluate(tab, page.removeHandoffCard()).catch(logFailure("handoff card"));
    };
    for (let waited = 0; waited < seconds * MS_PER_SECOND; waited += HANDOFF_POLL_MS) {
      const state = await bridgeCall<string>({ op: "handoffStatus", tab });
      if (state === "continued") {
        await end();
        return "continued: the user finished; the tab is back with the agent";
      }
      if (state === "closed") {
        await bridgeCall({ op: "handoffEnd", tab });
        throw new Error("the user closed the tab instead of finishing");
      }
      await sleep(HANDOFF_POLL_MS);
    }
    await end();
    throw new Error(`the user did not finish in ${seconds}s; the tab is back with the agent`);
  },
  async text(args) {
    const tab = arg(args, 0, "TAB");
    await show(tab, "Reading page");
    return evaluate(tab, "document.body.innerText");
  },
  async snapshot(args) {
    const tab = arg(args, 0, "TAB");
    await show(tab, "Checking page");
    return evaluate(tab, page.snapshot(""));
  },
  async find(args) {
    const tab = arg(args, 0, "TAB");
    const text = arg(args, 1, "TEXT");
    await show(tab, `Looking for "${text}"`);
    return evaluate(tab, page.snapshot(text));
  },
  async eval(args) {
    const tab = arg(args, 0, "TAB");
    await show(tab, "Running script");
    return evaluate(tab, arg(args, 1, "JS"));
  },
  async body(args) {
    const answer = record(
      await bridgeCall({ op: "body", tab: arg(args, 0, "TAB"), match: arg(args, 1, "URL-PART") }),
    );
    const asText = (value: unknown) => (typeof value === "string" ? value : "");
    const url = asText(field(answer, "url"));
    const body = asText(field(answer, "body"));
    if (field(answer, "base64Encoded") === true) {
      return `${url}\n(binary response, ${body.length} base64 characters, not shown)`;
    }
    const cut = field(answer, "truncated") === true ? "\n(cut: the body is longer than shown)" : "";
    return `${url}\n${body}${cut}`;
  },
  async frames(args) {
    const frames = await bridgeCall<{ id: string; url: string; depth: number }[]>({
      op: "frames",
      tab: arg(args, 0, "TAB"),
    });
    return frames.map((frame) => `${"  ".repeat(frame.depth)}${frame.id}\t${frame.url}`).join("\n");
  },
  async "frame-eval"(args) {
    return valueOf(
      await bridgeCall<EvalOutcome>({
        op: "frameEval",
        tab: arg(args, 0, "TAB"),
        frame: arg(args, 1, "FRAME"),
        expression: arg(args, 2, "JS"),
      }),
    );
  },
  async click(args) {
    const tab = arg(args, 0, "TAB");
    const target = arg(args, 1, "SEL|@N");
    await show(tab, "Clicking", target);
    return session(tab, async (send) => {
      await clickIn(send, target);
      return "clicked";
    });
  },
  async type(args) {
    const tab = arg(args, 0, "TAB");
    const target = arg(args, 1, "SEL|@N");
    const text = arg(args, 2, "TEXT");
    await show(tab, "Typing", target);
    return session(tab, async (send) => {
      await evaluateIn(send, page.focusAndSelect(target));
      await send("Input.insertText", { text });
      return "typed";
    });
  },
  async fill(args) {
    const tab = arg(args, 0, "TAB");
    const fields = page.fieldPairs(args.slice(1));
    await show(tab, `Filling ${fields.length} field${fields.length === 1 ? "" : "s"}`);
    // Every change goes through Input events, never a script setting .value, so the blockInput rule covers fill too.
    return session(tab, async (send) => {
      const filled: string[] = [];
      for (const [target, value] of fields) {
        const kind = String(await evaluateIn(send, page.fieldKind(target)));
        if (kind === "checkbox" || kind === "radio") {
          const checked = (await evaluateIn(send, page.isChecked(target))) === true;
          if (checked !== page.wantsChecked(value) && !(kind === "radio" && checked)) {
            await clickIn(send, target);
          }
        } else if (page.TEXT_KINDS.has(kind)) {
          await evaluateIn(send, page.focusAndSelect(target));
          await send("Input.insertText", { text: value });
          await evaluateIn(send, page.commitChange(target));
        } else {
          throw new Error(
            `${target} is a ${kind} field; fill handles text fields, checkboxes and radios (filled so far: ${filled.join(", ") || "none"})`,
          );
        }
        filled.push(`${target} ${kind}`);
      }
      // Names the fields, never the values: a password or one-time code must not land in the agent's log.
      return `filled ${filled.join(", ")}`;
    });
  },
  async key(args) {
    const tab = arg(args, 0, "TAB");
    const key = arg(args, 1, "KEY");
    const known = Object.hasOwn(KEYS, key) ? KEYS[key] : undefined;
    if (!known && key.length !== 1) {
      throw new Error(
        `unknown key "${key}"; use one of ${Object.keys(KEYS).join(", ")} or a single character`,
      );
    }
    const { code, vk, text } = known ?? {
      code: `Key${key.toUpperCase()}`,
      vk: key.toUpperCase().charCodeAt(0),
      text: key,
    };
    await show(tab, `Pressing ${key}`);
    return session(tab, async (send) => {
      const event = { key, code, windowsVirtualKeyCode: vk };
      await send("Input.dispatchKeyEvent", {
        ...event,
        type: text ? "keyDown" : "rawKeyDown",
        text,
      });
      await send("Input.dispatchKeyEvent", { ...event, type: "keyUp" });
      return "pressed";
    });
  },
  async scroll(args) {
    const tab = arg(args, 0, "TAB");
    await show(tab, "Scrolling");
    const [, direction = "down"] = args;
    return evaluate(tab, page.scrollTo(direction));
  },
  async wait(args) {
    const tab = arg(args, 0, "TAB");
    const target = arg(args, 1, "SEL|MS");
    if (/^\d+$/.test(target)) {
      await sleep(Number(target));
      return "ok";
    }
    for (let poll = 0; poll < ELEMENT_WAIT_POLLS; poll++) {
      if (await evaluate(tab, `!!document.querySelector(${JSON.stringify(page.cssFor(target))})`)) {
        return "found";
      }
      await sleep(ELEMENT_WAIT_POLL_MS);
    }
    throw new Error(
      `${target} did not appear in ${(ELEMENT_WAIT_POLLS * ELEMENT_WAIT_POLL_MS) / MS_PER_SECOND}s`,
    );
  },
  console: (args) => {
    const [, pattern] = args;
    return eventsFor(arg(args, 0, "TAB"), ["console"], pattern);
  },
  network: (args) => {
    const [, pattern] = args;
    return eventsFor(arg(args, 0, "TAB"), ["net"], pattern);
  },
  async shot(args) {
    const tab = arg(args, 0, "TAB");
    const file = arg(args, 1, "FILE");
    const [, , overlayFlag] = args;
    if (overlayFlag !== "--overlay") {
      await evaluate(tab, page.removeOverlay());
    }
    const { data } = await cdp<{ data: string }>(tab, "Page.captureScreenshot", {
      format: SCREENSHOT_FORMAT,
    });
    await Bun.write(file, Buffer.from(data, "base64"));
    return file;
  },
  async resize(args) {
    await cdp(arg(args, 0, "TAB"), "Emulation.setDeviceMetricsOverride", {
      width: intArg(args, 1, "W"),
      height: intArg(args, 2, "H"),
      deviceScaleFactor: 1,
      mobile: false,
    });
    return "ok";
  },
  close: (args) => bridgeCall({ op: "close", tab: arg(args, 0, "TAB") }),
};

const [name = "", ...args] = process.argv.slice(2);
const command = Object.hasOwn(commands, name) ? commands[name] : undefined;
if (!command) {
  console.error(USAGE);
  process.exit(EXIT_USAGE);
}
try {
  if (name !== "bridge") {
    await ensureBridge();
  }
  const output = await command(args);
  if (output !== undefined) {
    console.log(typeof output === "string" ? output : JSON.stringify(output));
  }
} catch (error) {
  const [firstLine] = (error instanceof Error ? error.message : String(error)).split("\n");
  console.error(`error: ${firstLine}`);
  process.exit(EXIT_FAILURE);
}
