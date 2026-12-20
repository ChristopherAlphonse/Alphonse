import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { EXTENSION_ORIGIN } from "../shared/config.ts";
import { record } from "../shared/util.ts";

const FIRST_USER_ARG = 2;
const [portArg = "", storageArg = "{}", deadlineArg = ""] = process.argv.slice(FIRST_USER_ARG);
const extensionDir = resolve(import.meta.dir, "../../extension");
const log = (entry: object) => console.log(JSON.stringify(entry));
const parse = (raw: string): unknown => JSON.parse(raw);

type Listener = (...args: unknown[]) => unknown;
type Change = { oldValue?: unknown; newValue?: unknown };
const store = record(parse(storageArg));
const storageListeners: Listener[] = [];
const keysOf = (keys: unknown): string[] =>
  [keys].flat().filter((key): key is string => typeof key === "string");

function changed(changes: Record<string, Change>): void {
  log({ ev: "storage", changes: Object.keys(changes) });
  for (const listener of storageListeners) {
    listener(changes, "local");
  }
}

const local = {
  get(keys?: unknown) {
    const wanted = keys === undefined ? Object.keys(store) : keysOf(keys);
    return Promise.resolve(
      Object.fromEntries(wanted.filter((key) => key in store).map((key) => [key, store[key]])),
    );
  },
  set(items: Record<string, unknown>) {
    const changes = Object.fromEntries(
      Object.entries(items).map(([key, value]) => [key, { oldValue: store[key], newValue: value }]),
    );
    Object.assign(store, items);
    changed(changes);
    return Promise.resolve();
  },
  remove(keys: unknown) {
    const changes = Object.fromEntries(keysOf(keys).map((key) => [key, { oldValue: store[key] }]));
    for (const key of keysOf(keys)) {
      delete store[key];
    }
    changed(changes);
    return Promise.resolve();
  },
};

const GRANTED_TAB = 5;
const GROUP_ID = 1;
const keep = () => null;
const listeners = new Map<string, Listener[]>();
const POPUP_TAB = 6;
const MAIN_WINDOW = 1;
const POPUP_WINDOW = 2;
const ISOLATED_CONTEXT_ID = 77;
const NO_GROUP = -1;
const DEBUGGER_ANSWERS: Record<string, unknown> = {
  "Page.getFrameTree": {
    frameTree: {
      frame: { id: "TOP", url: "https://example.com/" },
      childFrames: [
        { frame: { id: "ALLOWED", url: "https://pay.example.com/widget" } },
        { frame: { id: "BLOCKED", url: "https://replit.com/embed" } },
      ],
    },
  },
  "Page.createIsolatedWorld": { executionContextId: ISOLATED_CONTEXT_ID },
  "Runtime.evaluate": { result: { value: "ran" } },
  "Network.getResponseBody": { body: '{"orders":[1,2]}', base64Encoded: false },
};
const ANSWERS: Record<string, (...args: unknown[]) => unknown> = {
  "tabs.query": () => [],
  "tabGroups.query": () => [],
  "tabs.get": (tabId) => {
    if (tabId === POPUP_TAB) {
      return {
        id: POPUP_TAB,
        groupId: NO_GROUP,
        windowId: POPUP_WINDOW,
        url: "https://example.com/popup",
      };
    }
    if (tabId !== GRANTED_TAB) {
      throw new Error(`No tab with id: ${String(tabId)}`);
    }
    return {
      id: GRANTED_TAB,
      groupId: GROUP_ID,
      windowId: MAIN_WINDOW,
      url: "https://example.com/",
    };
  },
  "debugger.sendCommand": (_target, method) => DEBUGGER_ANSWERS[String(method)] ?? {},
  "tabGroups.get": () => ({ id: GROUP_ID, title: "Agent" }),
};

function stub(path: string): unknown {
  return new Proxy(keep, {
    get: (_target, key) =>
      key === "addListener"
        ? (listener: Listener) =>
            void listeners.set(path, [...(listeners.get(path) ?? []), listener])
        : stub(`${path}.${String(key)}`),
    apply: (_target, _this, args: unknown[]) => {
      log({ ev: "chrome", call: path, args });
      const answer = ANSWERS[path];
      try {
        return Promise.resolve(answer?.(...args));
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
  });
}

async function fireFromStdin(): Promise<void> {
  for await (const line of console) {
    const command = record(parse(line));
    const fire = command["fire"];
    const path = typeof fire === "string" ? fire : "";
    const args = Array.isArray(command["args"]) ? command["args"] : [];
    for (const listener of listeners.get(path) ?? []) {
      await listener(...args);
    }
    log({ ev: "fired", path });
  }
}

const sessionStore: Record<string, unknown> = {};
const session = {
  get: (keys?: unknown) =>
    Promise.resolve(Object.fromEntries(keysOf(keys).map((key) => [key, sessionStore[key]]))),
  set(items: Record<string, unknown>) {
    Object.assign(sessionStore, items);
    log({ ev: "session", keys: Object.keys(items) });
    return Promise.resolve();
  },
};

const known: Record<string, unknown> = {
  storage: {
    local,
    session,
    managed: { get: () => Promise.resolve({}) },
    onChanged: { addListener: (listener: Listener) => void storageListeners.push(listener) },
  },
};
const chromeApi = new Proxy(known, { get: (target, key: string) => target[key] ?? stub(key) });

class ExtensionSocket extends WebSocket {
  constructor(url: string) {
    super(url, { headers: { Origin: EXTENSION_ORIGIN } });
  }

  override send(data: string): void {
    log({ ev: "sent", data: parse(data) });
    super.send(data);
  }
}
Object.assign(globalThis, { chrome: chromeApi, WebSocket: ExtensionSocket });

const shipped = readFileSync(join(extensionDir, "background.js"), "utf8");
const DEADLINE_PATTERN = /const HANDSHAKE_DEADLINE_MS = [\d_]+;/;
if (!DEADLINE_PATTERN.test(shipped)) {
  throw new Error("background.js no longer declares HANDSHAKE_DEADLINE_MS; update the harness");
}
const source = shipped
  .replace(/const BRIDGE_PORT = \d+;/, `const BRIDGE_PORT = ${Number(portArg)};`)
  .replace(DEADLINE_PATTERN, `const HANDSHAKE_DEADLINE_MS = ${Number(deadlineArg)};`)
  .replace(
    /from "\.\/([\w-]+\.js)"/g,
    (_match, file: string) => `from "${pathToFileURL(join(extensionDir, file)).href}"`,
  );
const copy = join(mkdtempSync(join(tmpdir(), "browse-ext-")), "background.js");
writeFileSync(copy, source);
await import(pathToFileURL(copy).href);
log({ ev: "ready" });
await fireFromStdin();
