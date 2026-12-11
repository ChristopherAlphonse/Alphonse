import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Runs the real extension/background.js in Bun against a stand-in `chrome`, and prints one JSON line per thing it does.
// The test reads those lines: what the extension sent on its socket, which browser APIs it called, what it stored.

const [portArg = "", storageArg = "{}"] = process.argv.slice(2);
const extensionDir = resolve(import.meta.dir, "../../extension");
const log = (entry: object) => console.log(JSON.stringify(entry));

type Listener = (...args: unknown[]) => unknown;
const store: Record<string, unknown> = JSON.parse(storageArg) as Record<string, unknown>;
const storageListeners: Listener[] = [];

function changed(changes: Record<string, { oldValue?: unknown; newValue?: unknown }>): void {
  log({ ev: "storage", changes: Object.keys(changes) });
  for (const listener of storageListeners) {
    listener(changes, "local");
  }
}

const local = {
  get(keys?: string | string[]) {
    const wanted = keys === undefined ? Object.keys(store) : [keys].flat();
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
  remove(keys: string | string[]) {
    const changes = Object.fromEntries([keys].flat().map((key) => [key, { oldValue: store[key] }]));
    for (const key of [keys].flat()) {
      delete store[key];
    }
    changed(changes);
    return Promise.resolve();
  },
};

const EMPTY_LISTS = new Set(["tabs.query", "tabGroups.query"]);

/** Every chrome API the test does not spell out: listeners are kept, calls are logged and resolve empty. */
function stub(path: string): unknown {
  return new Proxy(() => {}, {
    get: (_target, key) => (key === "addListener" ? () => {} : stub(`${path}.${String(key)}`)),
    apply: () => {
      log({ ev: "chrome", call: path });
      return Promise.resolve(EMPTY_LISTS.has(path) ? [] : undefined);
    },
  });
}

const chromeApi = new Proxy(
  {
    storage: {
      local,
      managed: { get: () => Promise.resolve({}) },
      onChanged: { addListener: (listener: Listener) => void storageListeners.push(listener) },
    },
  } as Record<string, unknown>,
  { get: (target, key: string) => target[key] ?? stub(key) },
);
Object.assign(globalThis, { chrome: chromeApi });

const nativeSend = WebSocket.prototype.send;
WebSocket.prototype.send = function send(this: WebSocket, data: string) {
  log({ ev: "sent", data: JSON.parse(data) as unknown });
  nativeSend.call(this, data);
};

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
