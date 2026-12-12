import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import {
  BRIDGE_HOST,
  BRIDGE_PIDFILE,
  BRIDGE_PORT,
  EXTENSION_ORIGIN,
  EXTENSION_REPLY_TIMEOUT_MS,
  HTTP_BAD_REQUEST,
  HTTP_FORBIDDEN,
  HTTP_UNAUTHORIZED,
  PAIRING_KEY_FILE,
  PROTOCOL_VERSION,
  STATE_DIR,
  TOKEN_FILE,
} from "../shared/config.ts";
import { formatCode, type Handshake } from "../../extension/pairing.js";
import { EventStore, Tracker, type EventKind } from "./events.ts";
import { BridgeHandshake, PairingStore } from "./pairing.ts";
import {
  field,
  logFailure,
  record,
  refuseElevated,
  text,
  writePrivate,
  type Params,
} from "../shared/util.ts";

const MS_PER_SECOND = 1000;

type Reply = { resolve: (value: unknown) => void; reject: (error: Error) => void };
type Request = {
  op: string;
  tab?: string | undefined;
  kinds?: EventKind[] | undefined;
  pattern?: string | undefined;
};
type Socket = { send(message: string): void; close?(code?: number, reason?: string): void };
type ExtensionMessage = {
  id?: number | undefined;
  result?: unknown;
  error?: string | undefined;
  event?: { tab: string; method: string; params: Record<string, unknown> } | undefined;
};

const KINDS: readonly string[] = ["console", "net"];
// The same limits as extension/schema.js, which checks them again on the other side.
const MATCH_LENGTH_MAX = 500;
const EXPRESSION_LENGTH_MAX = 100_000;

type FieldCheck = (value: unknown) => boolean;
const isText: FieldCheck = (value) => typeof value === "string";
const FIELD_CHECKS: Record<string, FieldCheck> = {
  tab: (value) => typeof value === "string" && /^\d{1,10}$/.test(value),
  method: (value) => typeof value === "string" && /^[A-Z][A-Za-z]*\.[a-z][A-Za-z]*$/.test(value),
  params: (value) => typeof value === "object" && value !== null && !Array.isArray(value),
  message: isText,
  pattern: isText,
  match: (value) =>
    typeof value === "string" && value.length > 0 && value.length <= MATCH_LENGTH_MAX,
  frame: (value) => typeof value === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(value),
  expression: (value) =>
    typeof value === "string" && value.length > 0 && value.length <= EXPRESSION_LENGTH_MAX,
  kinds: (value) => Array.isArray(value) && value.every((kind) => KINDS.includes(kind)),
};

// The whole command surface. A request names one of these and carries only its fields, each of the right type;
// anything else is refused here, before it can reach the extension.
const OPS: Record<string, readonly string[]> = {
  status: [],
  pair: [],
  unpair: [],
  events: ["tab", "kinds", "pattern"],
  rules: [],
  tabs: [],
  open: [],
  close: ["tab"],
  cdp: ["tab", "method", "params"],
  handoff: ["tab", "message"],
  handoffStatus: ["tab"],
  handoffEnd: ["tab"],
  body: ["tab", "match"],
  frames: ["tab"],
  frameEval: ["tab", "frame", "expression"],
};

export function parseRequest(body: unknown): (Request & Params) | null {
  const fields = record(body);
  const op = field(fields, "op");
  if (typeof op !== "string" || !Object.hasOwn(OPS, op)) {
    return null;
  }
  const allowed = OPS[op] ?? [];
  const request: Params = { op };
  for (const [key, value] of Object.entries(fields)) {
    if (key === "op") {
      continue;
    }
    if (!allowed.includes(key) || !FIELD_CHECKS[key]?.(value)) {
      return null;
    }
    request[key] = value;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- every field was checked against FIELD_CHECKS above
  return request as Request & Params;
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch (error) {
    console.log(`ignored a message from the extension that is not JSON: ${String(error)}`);
    return null;
  }
}

function parseMessage(raw: string): ExtensionMessage {
  const fields = record(parseJson(raw));
  const id = field(fields, "id");
  const error = field(fields, "error");
  const event = record(field(fields, "event"));
  const tab = field(event, "tab");
  const method = field(event, "method");
  return {
    id: typeof id === "number" ? id : undefined,
    result: field(fields, "result"),
    error: typeof error === "string" ? error : undefined,
    event:
      typeof tab === "string" && typeof method === "string"
        ? { tab, method, params: record(field(event, "params")) }
        : undefined,
  };
}

// WebSocket close code for "policy violation": the peer failed the pairing handshake.
const CLOSE_POLICY = 1008;

export function parseHandshake(raw: string): Handshake {
  const fields = record(parseJson(raw));
  const pick = (key: string) => {
    const value = field(fields, key);
    return typeof value === "string" ? value : undefined;
  };
  const pub = record(field(fields, "pub"));
  return {
    hs: pick("hs") ?? "",
    nonce: pick("nonce"),
    proof: pick("proof"),
    pub: Object.keys(pub).length
      ? // oxlint-disable-next-line id-length -- JWK names the point coordinates x and y
        { kty: text(pub["kty"]), crv: text(pub["crv"]), x: text(pub["x"]), y: text(pub["y"]) }
      : undefined,
  };
}

const forbid = (why: string) => new Response(why, { status: HTTP_FORBIDDEN });

export class Relay {
  private socket: Socket | null = null;
  private nextId = 0;
  private readonly pending = new Map<number, Reply>();

  get connected(): boolean {
    return this.socket !== null;
  }

  attach(socket: Socket): void {
    this.socket = socket;
  }

  disconnect(reason: string): void {
    const socket = this.socket;
    if (socket) {
      this.detach(socket);
      socket.close?.(CLOSE_POLICY, reason);
    }
  }

  /** Ignores a socket that was already replaced, so a late close cannot drop the new connection. */
  detach(socket: Socket): void {
    if (this.socket !== socket) {
      return;
    }
    this.socket = null;
    for (const [id, reply] of this.pending) {
      this.pending.delete(id);
      reply.reject(new Error("extension disconnected"));
    }
  }

  call(request: object): Promise<unknown> {
    const socket = this.socket;
    if (!socket) {
      return Promise.reject(
        new Error("extension not connected; load browser/extension in Chrome (see SKILL.md)"),
      );
    }
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(
          new Error(`extension did not answer in ${EXTENSION_REPLY_TIMEOUT_MS / MS_PER_SECOND}s`),
        );
      }, EXTENSION_REPLY_TIMEOUT_MS);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      socket.send(JSON.stringify({ id, ...request }));
    });
  }

  settle(message: ExtensionMessage): void {
    const reply = message.id === undefined ? undefined : this.pending.get(message.id);
    if (message.id === undefined || !reply) {
      return;
    }
    this.pending.delete(message.id);
    if (message.error) {
      reply.reject(new Error(message.error));
    } else {
      reply.resolve(message.result);
    }
  }
}

export function runBridge(): void {
  refuseElevated();
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(BRIDGE_PIDFILE, String(process.pid));
  const token = randomUUID();
  writePrivate(TOKEN_FILE, token);

  const relay = new Relay();
  const pairing = new PairingStore(PAIRING_KEY_FILE);
  const handshakes = new WeakMap<object, BridgeHandshake>();
  const store = new EventStore();
  const trackers = new Map<string, Tracker>();

  const onEvent = ({ tab, method, params }: NonNullable<ExtensionMessage["event"]>): void => {
    let tracker = trackers.get(tab);
    if (!tracker) {
      tracker = new Tracker();
      trackers.set(tab, tracker);
    }
    const { line, dialogAnswer } = tracker.react(method, params);
    if (line) {
      store.add(tab, line);
    }
    if (dialogAnswer !== undefined) {
      // A dialog freezes the page until answered. If the answer fails the page is already gone, so there is nothing to do.
      relay
        .call({
          op: "cdp",
          tab,
          method: "Page.handleJavaScriptDialog",
          params: { accept: dialogAnswer },
        })
        .catch(logFailure("could not answer the page dialog"));
    }
  };

  const answer = (request: Request): Promise<unknown> => {
    switch (request.op) {
      case "status":
        return Promise.resolve({
          ext: relay.connected,
          keyId: pairing.keyId(),
          version: PROTOCOL_VERSION,
        });
      case "pair":
        return Promise.resolve({ code: formatCode(pairing.mint()) });
      case "unpair":
        pairing.revoke();
        relay.disconnect("unpaired");
        return Promise.resolve("unpaired");
      case "events":
        return Promise.resolve(
          store.query(request.tab ?? "", request.kinds ?? [], request.pattern),
        );
      default:
        return relay.call(request);
    }
  };

  Bun.serve({
    hostname: BRIDGE_HOST,
    port: BRIDGE_PORT,
    async fetch(req, server) {
      if (req.headers.get("host") !== `${BRIDGE_HOST}:${BRIDGE_PORT}`) {
        return forbid("bad host");
      }
      const { pathname } = new URL(req.url);
      if (pathname === "/ping") {
        return new Response("ok");
      }
      const origin = req.headers.get("origin");
      if (pathname === "/ext") {
        if (origin !== EXTENSION_ORIGIN) {
          return forbid("extension only");
        }
        return server.upgrade(req)
          ? undefined
          : new Response("upgrade failed", { status: HTTP_BAD_REQUEST });
      }
      if (origin) {
        return forbid("browser pages are not allowed");
      }
      if (req.headers.get("authorization") !== `Bearer ${token}`) {
        return new Response("unauthorized", { status: HTTP_UNAUTHORIZED });
      }
      const request = parseRequest(await req.json().catch(logFailure("request body is not JSON")));
      if (!request) {
        return new Response("body must be JSON naming a known op with only its fields", {
          status: HTTP_BAD_REQUEST,
        });
      }
      return answer(request).then(
        (result) => Response.json({ result }),
        (error: Error) => Response.json({ error: error.message }),
      );
    },
    websocket: {
      open(ws) {
        const handshake = new BridgeHandshake(pairing);
        handshakes.set(ws, handshake);
        ws.send(JSON.stringify(handshake.hello()));
      },
      close: (ws) => relay.detach(ws),
      async message(ws, data) {
        const handshake = handshakes.get(ws);
        if (handshake) {
          const step = await handshake.onMessage(parseHandshake(String(data)));
          if (step.send) {
            ws.send(JSON.stringify(step.send));
          }
          if (step.fail) {
            console.log(`extension refused: ${step.fail}`);
            ws.close(CLOSE_POLICY, step.fail);
          } else if (step.trusted) {
            handshakes.delete(ws);
            relay.attach(ws);
          }
          return;
        }
        const message = parseMessage(String(data));
        if (message.event) {
          onEvent(message.event);
        } else {
          relay.settle(message);
        }
      },
    },
  });
}
