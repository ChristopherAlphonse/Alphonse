import { realpathSync, statSync } from "node:fs";
import { basename, resolve } from "node:path";
import { runBridge } from "../bridge/bridge.ts";
import { arg, intArg } from "./args.ts";
import {
  bridgeCall,
  bridgeReady,
  cdp,
  eventsFor,
  evaluate,
  evaluateIn,
  session,
  valueOf,
  type EvalOutcome,
} from "../client/client.ts";
import {
  ELEMENT_WAIT_POLLS,
  ELEMENT_WAIT_POLL_MS,
  EXTENSION_CONNECT_POLLS,
  EXTENSION_CONNECT_POLL_MS,
  HANDOFF_OUTAGE_MAX_MS,
  HANDOFF_POLL_MS,
  HANDOFF_TIMEOUT_S,
  PAIRING_CODE_TTL_MS,
  PAIRING_WAIT_POLL_MS,
} from "../shared/config.ts";
import {
  formatBody,
  formatFrames,
  formatRules,
  formatTabs,
  type Frame,
  type Tab,
} from "./format.ts";
import { offerExtensionSetup } from "../client/startup.ts";
import {
  agent,
  announce,
  clickIn,
  drawOverlay,
  MS_PER_SECOND,
  show,
  waitLoaded,
  warnOnChallenge,
} from "../client/tab.ts";
import { field, logFailure, record, sleep } from "../shared/util.ts";
import * as page from "../client/page.ts";

const MS_PER_MINUTE = 60_000;
const SCREENSHOT_FORMAT = "png";
const SMALL_SCREENSHOT_EDGE_MAX = 1280;
const TEXT_CHARS_MAX = 6000;
const FIND_TEXT_SHOWN_MAX = 60;
const SCROLL_MOVES: ReadonlySet<string> = new Set(["down", "up", "top", "bottom"]);
const OPENING = "Opening the page";

function openAction(url: string): string {
  try {
    return `open ${new URL(url).host || url.slice(FIRST_CHARACTER_INDEX, FIND_TEXT_SHOWN_MAX)}`;
  } catch {
    return "open a page";
  }
}
const DEFAULT_DEVICE_SCALE_FACTOR = 1;
const TAB_ARG = 0;
const FIRST_ARG = 0;
const ARG_AFTER_TAB = 1;
const ARG_AFTER_TARGET = 2;
const WIDTH_ARG = 1;
const HEIGHT_ARG = 2;
const NEXT_ARG = 1;
const NOT_FOUND = -1;
const SINGLE_CHARACTER_LENGTH = 1;
const SINGULAR_COUNT = 1;
const FIRST_CHARACTER_INDEX = 0;
const FULL_SCALE = 1;
const LAST_STEP = -1;
const PAIR_STEPS =
  "Run `browse pair` and enter its code in the extension's options (right-click its icon, Options).";

export type Command = (args: string[]) => Promise<unknown>;

const described = (target: string, label: string): string =>
  label && label !== target ? `${target} ${label}` : target;

function capped(text: string, max: number, tab: string): string {
  if (text.length <= max) {
    return text;
  }
  const more = text.length - max;
  return `${text.slice(FIRST_CHARACTER_INDEX, max)}\n… ${more} more characters; \`text ${tab} --max ${text.length}\` shows them, \`find ${tab} TEXT\` finds a control`;
}

async function smallShot(tab: string): Promise<object> {
  const viewport = record(
    await evaluate(tab, "({ width: innerWidth, height: innerHeight, ratio: devicePixelRatio })"),
  );
  const [width, height, ratio] = [
    Number(field(viewport, "width")),
    Number(field(viewport, "height")),
    Number(field(viewport, "ratio")) || DEFAULT_DEVICE_SCALE_FACTOR,
  ];
  const fit = Math.min(FULL_SCALE, SMALL_SCREENSHOT_EDGE_MAX / Math.max(width, height));
  return {
    format: SCREENSHOT_FORMAT,
    clip: {
      // oxlint-disable-next-line id-length -- DevTools names this parameter x
      x: 0,
      // oxlint-disable-next-line id-length -- DevTools names this parameter y
      y: 0,
      width,
      height,
      scale: fit / ratio,
    },
  };
}

const LOGIN_FIELD = 'input[type="password"]';

function flagValue(args: string[], name: string): string | undefined {
  const at = args.indexOf(name);
  return at === NOT_FOUND ? undefined : arg(args, at + NEXT_ARG, name);
}

const handoffSeconds = (args: string[]): number => {
  const at = args.indexOf("--timeout");
  return at === NOT_FOUND ? HANDOFF_TIMEOUT_S : intArg(args, at + NEXT_ARG, "--timeout");
};

function handoffUntil(args: string[]): { untilGone?: string; untilUrl?: string } {
  const untilGone = args.includes("--login") ? LOGIN_FIELD : flagValue(args, "--until-gone");
  const untilUrl = flagValue(args, "--until-url");
  return { ...(untilGone ? { untilGone } : {}), ...(untilUrl ? { untilUrl } : {}) };
}

async function waitForUser(tab: string, seconds: number): Promise<string> {
  let failingSince: number | undefined;
  for (let waited = 0; waited < seconds * MS_PER_SECOND; waited += HANDOFF_POLL_MS) {
    const state = await bridgeCall<string>({ op: "handoffStatus", tab }).catch((error: unknown) => {
      failingSince ??= Date.now();
      if (Date.now() - failingSince > HANDOFF_OUTAGE_MAX_MS) {
        throw error;
      }
      return "unreachable";
    });
    if (state !== "unreachable") {
      failingSince = undefined;
    }
    if (state === "continued") {
      await bridgeCall({ op: "handoffEnd", tab });
      return "continued: the user is done; the tab is back with the agent";
    }
    if (state === "closed") {
      await bridgeCall({ op: "handoffEnd", tab });
      throw new Error("the user closed the tab instead of finishing");
    }
    if (state === "none") {
      return "continued: nothing was waiting on this tab; it is with the agent";
    }
    await sleep(HANDOFF_POLL_MS);
  }
  throw new Error(
    `still with the user after ${seconds}s; the tab stays theirs. Run \`browse handoff-wait ${tab}\` to keep waiting`,
  );
}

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

const singleCommands: Record<string, Command> = {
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
      const isNewlyPaired = status?.ext && status.keyId && status.keyId !== before;
      if (isNewlyPaired) {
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
    return formatRules(record(await bridgeCall({ op: "rules" })));
  },
  async tabs() {
    return formatTabs(await bridgeCall<Tab[]>({ op: "tabs" }));
  },
  async open(args) {
    const { id } = await bridgeCall<{ id: string }>({ op: "open" });
    const url = arg(args, FIRST_ARG, "URL");
    await announce(id, openAction(url));
    await cdp(id, "Page.navigate", { url });
    await waitLoaded(id);
    await warnOnChallenge(id).catch(logFailure("challenge check"));
    await drawOverlay(id, OPENING);
    return id;
  },
  async goto(args) {
    const tab = arg(args, TAB_ARG, "TAB");
    const url = arg(args, ARG_AFTER_TAB, "URL");
    await announce(tab, openAction(url));

    const inPage = await evaluate(
      tab,
      `(() => { const u = new URL(${page.quote(url)}, location.href);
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
    await drawOverlay(tab, OPENING);
    return `at ${String(await evaluate(tab, "location.href"))}`;
  },
  async handoff(args) {
    const tab = arg(args, TAB_ARG, "TAB");
    const message = arg(args, ARG_AFTER_TAB, "MESSAGE");
    await bridgeCall({ op: "handoff", tab, message, agent: agent(), ...handoffUntil(args) });
    return waitForUser(tab, handoffSeconds(args));
  },
  "handoff-wait": (args) => waitForUser(arg(args, TAB_ARG, "TAB"), handoffSeconds(args)),
  async text(args) {
    const tab = arg(args, TAB_ARG, "TAB");
    const maxAt = args.indexOf("--max");
    const max = maxAt === NOT_FOUND ? TEXT_CHARS_MAX : intArg(args, maxAt + NEXT_ARG, "--max");
    await show(tab, { doing: "Reading the page", action: "read page text" });
    return capped(String(await evaluate(tab, "document.body.innerText")), max, tab);
  },
  async snapshot(args) {
    const tab = arg(args, TAB_ARG, "TAB");
    await show(tab, { doing: "Listing what can be clicked", action: "list clickable elements" });
    return evaluate(tab, page.snapshot(""));
  },
  async find(args) {
    const tab = arg(args, TAB_ARG, "TAB");
    const text = arg(args, ARG_AFTER_TAB, "TEXT");
    const shown = text.slice(FIRST_CHARACTER_INDEX, FIND_TEXT_SHOWN_MAX);
    await show(tab, { doing: `Looking for "${shown}"`, action: `find "${shown}"` });
    return evaluate(tab, page.snapshot(text));
  },
  async eval(args) {
    const tab = arg(args, TAB_ARG, "TAB");
    await show(tab, { doing: "Running a script", action: "run script" });
    return evaluate(tab, arg(args, ARG_AFTER_TAB, "JS"));
  },
  async body(args) {
    return formatBody(
      record(
        await bridgeCall({
          op: "body",
          tab: arg(args, TAB_ARG, "TAB"),
          match: arg(args, ARG_AFTER_TAB, "URL-PART"),
        }),
      ),
    );
  },
  async frames(args) {
    return formatFrames(
      await bridgeCall<Frame[]>({ op: "frames", tab: arg(args, TAB_ARG, "TAB") }),
    );
  },
  async "frame-eval"(args) {
    return valueOf(
      await bridgeCall<EvalOutcome>({
        op: "frameEval",
        tab: arg(args, TAB_ARG, "TAB"),
        frame: arg(args, ARG_AFTER_TAB, "FRAME"),
        expression: arg(args, ARG_AFTER_TARGET, "JS"),
      }),
    );
  },
  async click(args) {
    const tab = arg(args, TAB_ARG, "TAB");
    const target = arg(args, ARG_AFTER_TAB, "SEL|@N");
    const label = await show(tab, { doing: "Clicking", action: "click" }, target);
    return session(tab, async (send) => {
      await clickIn(send, target);
      return `clicked ${described(target, label)}`;
    });
  },
  async type(args) {
    const tab = arg(args, TAB_ARG, "TAB");
    const target = arg(args, ARG_AFTER_TAB, "SEL|@N");
    const text = arg(args, ARG_AFTER_TARGET, "TEXT");
    const typed = `${text.length} character${text.length === SINGULAR_COUNT ? "" : "s"}`;
    const label = await show(tab, { doing: "Typing into", action: `type ${typed} into` }, target);
    return session(tab, async (send) => {
      await evaluateIn(send, page.focusAndSelect(target));
      await send("Input.insertText", { text });
      return `typed ${typed} into ${described(target, label)}`;
    });
  },
  fill(args) {
    const tab = arg(args, TAB_ARG, "TAB");
    const fields = page.fieldPairs(args.slice(ARG_AFTER_TAB));
    return session(tab, async (send) => {
      const filled: string[] = [];
      for (const [target, value] of fields) {
        const label = await show(tab, { doing: "Filling", action: "fill" }, target);
        const kind = String(await evaluateIn(send, page.fieldKind(target)));
        if (kind === "checkbox" || kind === "radio") {
          const checked = (await evaluateIn(send, page.isChecked(target))) === true;
          const isCheckedRadio = kind === "radio" && checked;
          const needsClick = checked !== page.wantsChecked(value) && !isCheckedRadio;
          if (needsClick) {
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
        filled.push(described(target, label));
      }
      return `filled ${filled.join(", ")}`;
    });
  },
  async upload(args) {
    const tab = arg(args, TAB_ARG, "TAB");
    const target = arg(args, ARG_AFTER_TAB, "SEL|@N");
    arg(args, ARG_AFTER_TARGET, "FILE");
    const files = args.slice(ARG_AFTER_TARGET).map((file) => {
      const real = realpathSync(resolve(file));
      if (!statSync(real).isFile()) {
        throw new Error(`${file} is not a file`);
      }
      return real;
    });
    const names = files.map((file) => basename(file)).join(", ");
    await show(
      tab,
      { doing: `Uploading ${names} into`, action: `upload ${files.length} file(s) into` },
      target,
    );
    return session(tab, async (send) => {
      const input = await send<{ result: { objectId?: string } } & EvalOutcome>(
        "Runtime.evaluate",
        {
          expression: page.elementOrThrow(target),
        },
      );
      valueOf(input);
      const { objectId } = input.result;
      if (!objectId) {
        throw new Error(`${target} is not an element`);
      }
      await send("DOM.setFileInputFiles", { objectId, files });
      return `uploaded ${files.map((file) => basename(file)).join(", ")} to ${target}`;
    });
  },
  async key(args) {
    const tab = arg(args, TAB_ARG, "TAB");
    const key = arg(args, ARG_AFTER_TAB, "KEY");
    const known = Object.hasOwn(KEYS, key) ? KEYS[key] : undefined;
    if (!known && key.length !== SINGLE_CHARACTER_LENGTH) {
      throw new Error(
        `unknown key "${key}"; use one of ${Object.keys(KEYS).join(", ")} or a single character`,
      );
    }
    const { code, vk, text } = known ?? {
      code: `Key${key.toUpperCase()}`,
      vk: key.toUpperCase().charCodeAt(FIRST_CHARACTER_INDEX),
      text: key,
    };
    await show(tab, { doing: `Pressing ${key}`, action: `press ${key}` });
    return session(tab, async (send) => {
      const event = { key, code, windowsVirtualKeyCode: vk };
      await send("Input.dispatchKeyEvent", {
        ...event,
        type: text ? "keyDown" : "rawKeyDown",
        text,
      });
      await send("Input.dispatchKeyEvent", { ...event, type: "keyUp" });
      return `pressed ${key}`;
    });
  },
  async scroll(args) {
    const tab = arg(args, TAB_ARG, "TAB");
    const [, direction = "down"] = args;
    const isMove = SCROLL_MOVES.has(direction);
    const label = isMove
      ? await show(tab, { doing: `Scrolling ${direction}`, action: `scroll ${direction}` })
      : await show(tab, { doing: "Scrolling to", action: "scroll to" }, direction);
    const top = await evaluate(tab, page.scrollTo(direction));
    return `scrolled ${isMove ? direction : `to ${described(direction, label)}`}; top of view at ${String(top)}px`;
  },
  async wait(args) {
    const tab = arg(args, TAB_ARG, "TAB");
    const target = arg(args, ARG_AFTER_TAB, "SEL|MS");
    if (/^\d+$/.test(target)) {
      await sleep(Number(target));
      return "ok";
    }
    await announce(tab, `wait for ${target.slice(FIRST_CHARACTER_INDEX, FIND_TEXT_SHOWN_MAX)}`);
    for (let poll = 0; poll < ELEMENT_WAIT_POLLS; poll++) {
      if (await evaluate(tab, `!!document.querySelector(${page.quote(page.cssFor(target))})`)) {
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
    return eventsFor(arg(args, TAB_ARG, "TAB"), ["console"], pattern);
  },
  network: (args) => {
    const [, pattern] = args;
    return eventsFor(arg(args, TAB_ARG, "TAB"), ["net"], pattern);
  },
  async shot(args) {
    const tab = arg(args, TAB_ARG, "TAB");
    const file = arg(args, ARG_AFTER_TAB, "FILE");
    await announce(tab, "take a screenshot");
    if (!args.includes("--overlay")) {
      await evaluate(tab, page.removeOverlay());
    }
    const full = args.includes("--full");
    const { data } = await cdp<{ data: string }>(
      tab,
      "Page.captureScreenshot",
      full ? { format: SCREENSHOT_FORMAT } : await smallShot(tab),
    );
    await Bun.write(file, Buffer.from(data, "base64"));
    return file;
  },
  async resize(args) {
    const tab = arg(args, TAB_ARG, "TAB");
    const [width, height] = [intArg(args, WIDTH_ARG, "W"), intArg(args, HEIGHT_ARG, "H")];
    await announce(tab, `resize the page to ${width}x${height}`);
    await cdp(tab, "Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: DEFAULT_DEVICE_SCALE_FACTOR,
      mobile: false,
    });
    return "ok";
  },
  close: (args) => bridgeCall({ op: "close", tab: arg(args, TAB_ARG, "TAB") }),
};

const SNAP_FLAG = "--snap";
const STEP_SEPARATOR = "--";
const SNAPPABLE = ["goto", "click", "type", "fill", "key", "scroll", "upload"];
const BATCHABLE: ReadonlySet<string> = new Set([
  ...SNAPPABLE,
  "text",
  "snapshot",
  "find",
  "eval",
  "wait",
  "shot",
  "console",
  "network",
]);

const outputText = (value: unknown): string =>
  typeof value === "string" ? value : JSON.stringify(value);

async function pageAfter(tab: string): Promise<string> {
  await waitLoaded(tab);
  const where = String(await evaluate(tab, "document.title + ' | ' + location.href"));
  return `now on ${where}\n${outputText(await evaluate(tab, page.snapshot("")))}`;
}

const FAILURE_LOGGED_MAX = 100;

const loggingFailure =
  (run: Command): Command =>
  async (args) => {
    try {
      return await run(args);
    } catch (error) {
      const [tab] = args;
      const [reason = ""] = (error instanceof Error ? error.message : String(error)).split("\n");
      const shouldAnnounce = tab && !/^(blocked|refused):/.test(reason);
      if (shouldAnnounce) {
        await announce(tab, `failed: ${reason.slice(FIRST_CHARACTER_INDEX, FAILURE_LOGGED_MAX)}`);
      }
      throw error;
    }
  };

const withSnap =
  (run: Command): Command =>
  async (args) => {
    if (!args.includes(SNAP_FLAG)) {
      return run(args);
    }
    const done = await run(args.filter((word) => word !== SNAP_FLAG));
    return `${outputText(done)}\n${await pageAfter(arg(args, TAB_ARG, "TAB"))}`;
  };

function splitSteps(words: string[]): string[][] {
  const steps: string[][] = [[]];
  for (const word of words) {
    if (word === STEP_SEPARATOR) {
      steps.push([]);
    } else {
      steps.at(LAST_STEP)?.push(word);
    }
  }
  return steps.filter((step) => step.length > 0);
}

async function runSteps(args: string[]): Promise<string> {
  const tab = arg(args, TAB_ARG, "TAB");
  const steps = splitSteps(args.slice(ARG_AFTER_TAB));
  if (steps.length === 0) {
    throw new Error('do needs steps: do TAB click @3 -- type @4 "Ada" -- key Enter --snap');
  }
  const lines: string[] = [];
  for (const [index, [name = "", ...rest]] of steps.entries()) {
    const number = index + 1;
    const command = BATCHABLE.has(name) ? commands[name] : undefined;
    try {
      if (!command) {
        throw new Error(`${name} cannot run inside do; use ${[...BATCHABLE].join(", ")}`);
      }
      lines.push(`${number} ${outputText(await command([tab, ...rest]))}`);
    } catch (error) {
      if (lines.length > 0) {
        console.log(lines.join("\n"));
      }
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`step ${number} (${name}) failed, later steps skipped: ${reason}`, {
        cause: error,
      });
    }
  }
  return lines.join("\n");
}

export const commands: Record<string, Command> = {
  ...singleCommands,
  ...Object.fromEntries(
    [...BATCHABLE].flatMap((name) => {
      const run = singleCommands[name];
      const snaps = SNAPPABLE.includes(name);
      return run ? [[name, loggingFailure(snaps ? withSnap(run) : run)]] : [];
    }),
  ),
  do: runSteps,
};
