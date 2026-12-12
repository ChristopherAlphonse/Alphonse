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
import { agent, clickIn, MS_PER_SECOND, show, waitLoaded, warnOnChallenge } from "../client/tab.ts";
import { logFailure, record, sleep } from "../shared/util.ts";
import * as page from "../client/page.ts";

const MS_PER_MINUTE = 60_000;
const SCREENSHOT_FORMAT = "png";
const PAIR_STEPS =
  "Run `browse pair` and enter its code in the extension's options (right-click its icon, Options).";

export type Command = (args: string[]) => Promise<unknown>;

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

export const commands: Record<string, Command> = {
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
    return formatRules(record(await bridgeCall({ op: "rules" })));
  },
  async tabs() {
    return formatTabs(await bridgeCall<Tab[]>({ op: "tabs" }));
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
    return formatBody(
      record(
        await bridgeCall({ op: "body", tab: arg(args, 0, "TAB"), match: arg(args, 1, "URL-PART") }),
      ),
    );
  },
  async frames(args) {
    return formatFrames(await bridgeCall<Frame[]>({ op: "frames", tab: arg(args, 0, "TAB") }));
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
