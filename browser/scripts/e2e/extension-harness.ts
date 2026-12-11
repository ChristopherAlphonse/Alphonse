import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { EXTENSION_ORIGIN } from "../config.ts";
import { record } from "../util.ts";

// Runs the real extension/background.js in Bun against a stand-in `chrome`, and prints one JSON line per thing it does.
// The test reads those lines: what the extension sent on its socket, which browser APIs it called, what it stored.

const [portArg = "", storageArg = "{}"] = process.argv.slice(2);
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

const EMPTY_LISTS = new Set(["tabs.query", "tabGroups.query"]);
const keep = () => null;

/** Every chrome API the test does not spell out: listeners are kept, calls are logged and resolve empty. */
function stub(path: string): unknown {
  return new Proxy(keep, {
    get: (_target, key) => (key === "addListener" ? keep : stub(`${path}.${String(key)}`)),
    apply: () => {
      log({ ev: "chrome", call: path });
      return Promise.resolve(EMPTY_LISTS.has(path) ? [] : undefined);
    },
  });
}

const known: Record<string, unknown> = {
  storage: {
    local,
    managed: { get: () => Promise.resolve({}) },
    onChanged: { addListener: (listener: Listener) => void storageListeners.push(listener) },
  },
};
const chromeApi = new Proxy(known, { get: (target, key: string) => target[key] ?? stub(key) });

// Chrome stamps every socket an extension opens with the extension's Origin; Bun does not, so the harness plays Chrome.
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

// The shipped file, with only its port and its relative imports changed, so the test never drives the user's real bridge.
const source = readFileSync(join(extensionDir, "background.js"), "utf8")
  .replace(/const BRIDGE_PORT = \d+;/, `const BRIDGE_PORT = ${Number(portArg)};`)
  .replace(
    /from "\.\/([\w-]+\.js)"/g,
    (_match, file: string) => `from "${pathToFileURL(join(extensionDir, file)).href}"`,
  );
const copy = join(mkdtempSync(join(tmpdir(), "browse-ext-")), "background.js");
writeFileSync(copy, source);
log({ ev: "ready" });
await import(pathToFileURL(copy).href);
