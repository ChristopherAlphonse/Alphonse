import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  ExtensionHandshake,
  type Handshake,
  newKeyPair,
  normalizeCode,
  publicJwk,
} from "../../extension/pairing.js";
import { parseHandshake } from "../bridge/bridge.ts";
import { EXTENSION_ORIGIN, PAIRING_FAILURES_MAX } from "../shared/config.ts";
import { field, type Params, record } from "../shared/util.ts";

const parse = (raw: string): Params => record(JSON.parse(raw) as unknown);

const SCRIPTS = join(import.meta.dir, "..");
const STARTUP_POLLS = 100;
const POLL_MS = 50;
const SETTLE_MS = 1500;
const E2E_TIMEOUT_MS = 30_000;
const HANDSHAKE_DEADLINE_MS = 1500;
const SQUATTER_NONCE = "5a".repeat(32);
const DEADLINE_SLACK_MS = 1000;
const RECONNECT_WINDOW_MS = 5000;
const CLOSE_POLICY = 1008;
const CLOSE_ACTIVE_CONNECTIONS = true;

type Proc = ReturnType<typeof Bun.spawn>;
const running: Proc[] = [];
afterEach(() => {
  for (const proc of running.splice(0)) {
    proc.kill();
  }
});

function freePort(): number {
  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const { port } = probe;
  void probe.stop(CLOSE_ACTIVE_CONNECTIONS);
  return port ?? 0;
}

type Bridge = {
  port: number;
  rpc: (body: object, headers?: Record<string, string>) => Promise<Response>;
  call: (body: object) => Promise<{ result?: unknown; error?: string }>;
  pairCode: () => Promise<string>;
};

async function startBridge(): Promise<Bridge> {
  const port = freePort();
  const state = mkdtempSync(join(tmpdir(), "browse-e2e-"));
  running.push(
    Bun.spawn([process.execPath, join(SCRIPTS, "browse.ts"), "bridge"], {
      env: { ...process.env, BROWSE_BRIDGE_PORT: String(port), BROWSE_STATE: state },
      stdout: "ignore",
      stderr: "ignore",
    }),
  );
  const base = `http://127.0.0.1:${port}`;
  for (let poll = 0; poll < STARTUP_POLLS; poll++) {
    if (
      await fetch(`${base}/ping`).then(
        (reply) => reply.ok,
        () => false,
      )
    ) {
      break;
    }
    await Bun.sleep(POLL_MS);
  }
  const token = readFileSync(join(state, "bridge.token"), "utf8");
  const rpc = (
    body: object,
    headers: Record<string, string> = { authorization: `Bearer ${token}` },
  ) => fetch(`${base}/rpc`, { method: "POST", headers, body: JSON.stringify(body) });
  const call = async (body: object) => {
    const reply = parse(await (await rpc(body)).text());
    const error = field(reply, "error");
    return { result: field(reply, "result"), ...(typeof error === "string" ? { error } : {}) };
  };
  const pairCode = async () => {
    const { result } = await call({ op: "pair" });
    return normalizeCode(field(record(result), "code")) ?? "";
  };
  return { port, rpc, call, pairCode };
}

type Client = {
  trusted: Promise<boolean>;
  closed: Promise<{ code: number; reason: string }>;
  newKey: () => string | undefined;
  sent: Handshake[];
  socket: WebSocket;
};

function extensionClient(
  port: number,
  options: {
    origin?: string;
    key?: string | null;
    code?: string | null;
    answer?: unknown;
    script?: Handshake[];
  },
): Client {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ext`, {
    headers: { Origin: options.origin ?? EXTENSION_ORIGIN },
  });
  const handshake = new ExtensionHandshake({
    key: options.key ?? null,
    code: options.code ?? null,
  });
  const sent: Handshake[] = [];
  let newKey: string | undefined;
  let isTrusted = false;
  let setTrusted: (value: boolean) => void = () => null;
  const trusted = new Promise<boolean>((done) => {
    setTrusted = done;
  });
  const closed = new Promise<{ code: number; reason: string }>((done) => {
    socket.addEventListener("close", (event) => {
      setTrusted(isTrusted);
      done({ code: event.code, reason: event.reason });
    });
  });
  const send = (message: Handshake) => {
    sent.push(message);
    socket.send(JSON.stringify(message));
  };
  socket.addEventListener("message", (event) => {
    void (async () => {
      const raw = String(event.data);
      if (isTrusted) {
        const id = field(parse(raw), "id");
        if (id !== undefined && options.answer !== undefined) {
          socket.send(JSON.stringify({ id, result: options.answer }));
        }
        return;
      }
      const message = parseHandshake(raw);
      if (options.script) {
        for (const scripted of options.script.splice(0)) {
          send(scripted);
        }
        return;
      }
      const step = await handshake.onMessage(message);
      if (step.send) {
        send(step.send);
      }
      if (step.trusted) {
        isTrusted = true;
        newKey = step.newKey;
        setTrusted(true);
      }
    })();
  });
  return { trusted, closed, newKey: () => newKey, sent, socket };
}

async function pairedClient(bridge: Bridge, answer = "real extension"): Promise<Client> {
  const client = extensionClient(bridge.port, { code: await bridge.pairCode(), answer });
  expect(await client.trusted).toBe(true);
  return client;
}

describe("bridge under attack", () => {
  test(
    "the HTTP API refuses no token, a browser page and a foreign Host",
    async () => {
      const bridge = await startBridge();
      expect((await bridge.rpc({ op: "status" }, {})).status).toBe(401);
      expect((await bridge.rpc({ op: "status" }, { origin: "https://evil.example" })).status).toBe(
        403,
      );
      const raw = await new Promise<string>((done) => {
        let reply = "";
        void Bun.connect({
          hostname: "127.0.0.1",
          port: bridge.port,
          socket: {
            open: (sock) =>
              void sock.write(
                "GET /ping HTTP/1.1\r\nHost: evil.example\r\nConnection: close\r\n\r\n",
              ),
            data: (_sock, chunk) => void (reply += chunk.toString()),
            close: () => done(reply),
          },
        });
      });
      expect(raw).toStartWith("HTTP/1.1 403");
    },
    E2E_TIMEOUT_MS,
  );

  test(
    "another extension's Origin never gets a socket",
    async () => {
      const bridge = await startBridge();
      const client = extensionClient(bridge.port, {
        origin: "chrome-extension://aaaabbbbccccddddeeeeffffgggghhhh",
      });
      expect((await client.closed).code).not.toBe(1000);
      expect(client.sent).toEqual([]);
    },
    E2E_TIMEOUT_MS,
  );

  test(
    "a forged Origin without the key is closed before it can answer anything",
    async () => {
      const bridge = await startBridge();
      await pairedClient(bridge);
      const impostor = extensionClient(bridge.port, { key: "ab".repeat(32) });
      expect(await impostor.closed).toEqual({
        code: CLOSE_POLICY,
        reason: "the extension is not paired with this bridge",
      });
    },
    E2E_TIMEOUT_MS,
  );

  test(
    "a wrong code is refused, and the right one pairs and carries commands",
    async () => {
      const bridge = await startBridge();
      await bridge.pairCode();
      const guess = extensionClient(bridge.port, { code: "000000000000" });
      expect((await guess.closed).reason).toBe("wrong pairing code");
      expect((await bridge.call({ op: "status" })).result).toMatchObject({
        ext: false,
        keyId: null,
      });

      await pairedClient(bridge, "tabs from the paired extension");
      expect(await bridge.call({ op: "tabs" })).toEqual({
        result: "tabs from the paired extension",
      });
    },
    E2E_TIMEOUT_MS,
  );

  test(
    `guessing codes online stops after ${PAIRING_FAILURES_MAX} tries, voiding the real code`,
    async () => {
      const bridge = await startBridge();
      const code = await bridge.pairCode();
      for (let tries = 0; tries < PAIRING_FAILURES_MAX; tries++) {
        await extensionClient(bridge.port, { code: "000000000000" }).closed;
      }
      const late = extensionClient(bridge.port, { code });
      expect((await late.closed).reason).toContain("no pairing code is waiting");
    },
    E2E_TIMEOUT_MS,
  );

  test(
    "a recorded handshake replayed on a new connection is refused",
    async () => {
      const bridge = await startBridge();
      const paired = await pairedClient(bridge);
      const recorded = extensionClient(bridge.port, { key: paired.newKey() ?? null });
      expect(await recorded.trusted).toBe(true);
      const auth = recorded.sent.find((message) => message.hs === "auth");
      const replay = extensionClient(bridge.port, { script: [auth ?? { hs: "auth" }] });
      expect((await replay.closed).reason).toBe("the extension is not paired with this bridge");
    },
    E2E_TIMEOUT_MS,
  );

  test(
    "an impostor cannot take over the trusted connection or answer its calls",
    async () => {
      const bridge = await startBridge();
      await pairedClient(bridge, "real answer");
      const impostor = new WebSocket(`ws://127.0.0.1:${bridge.port}/ext`, {
        headers: { Origin: EXTENSION_ORIGIN },
      });
      await new Promise((done) => {
        impostor.addEventListener("open", done);
      });
      for (let id = 1; id <= 3; id++) {
        impostor.send(JSON.stringify({ id, result: "forged answer" }));
      }
      expect(await bridge.call({ op: "tabs" })).toEqual({ result: "real answer" });
      expect((await bridge.call({ op: "status" })).result).toMatchObject({ ext: true });
    },
    E2E_TIMEOUT_MS,
  );

  test(
    "after revoke the old key no longer connects",
    async () => {
      const bridge = await startBridge();
      const paired = await pairedClient(bridge);
      expect(await bridge.call({ op: "unpair" })).toEqual({ result: "unpaired" });
      expect((await paired.closed).code).toBe(CLOSE_POLICY);
      const again = extensionClient(bridge.port, { key: paired.newKey() ?? null });
      expect((await again.closed).reason).toBe("the extension is not paired with this bridge");
    },
    E2E_TIMEOUT_MS,
  );
});

const isEvent = (line: Params, ev: string) => field(line, "ev") === ev;
const HARNESS_TAB = 5;

async function until(check: () => boolean | Promise<boolean>, what: string): Promise<void> {
  for (let poll = 0; poll < STARTUP_POLLS; poll++) {
    if (await check()) {
      return;
    }
    await Bun.sleep(POLL_MS);
  }
  throw new Error(`timed out waiting for ${what}`);
}

function startExtension(port: number, storage: object) {
  const proc = Bun.spawn(
    [
      process.execPath,
      resolve(SCRIPTS, "e2e/extension-harness.ts"),
      String(port),
      JSON.stringify(storage),
      String(HANDSHAKE_DEADLINE_MS),
    ],
    { stdin: "pipe", stdout: "pipe", stderr: "ignore" },
  );
  running.push(proc);
  const lines: Params[] = [];
  void (async () => {
    const decoder = new TextDecoder();
    let pending = "";
    for await (const chunk of proc.stdout) {
      const parts = (pending + decoder.decode(chunk)).split("\n");
      pending = parts.pop() ?? "";
      lines.push(...parts.filter((line) => line.startsWith("{")).map(parse));
    }
  })();
  const fired = (path: string) =>
    lines.filter((line) => isEvent(line, "fired") && field(line, "path") === path).length;
  return {
    lines,
    async fire(path: string, args: unknown[]) {
      const before = fired(path);
      void proc.stdin.write(`${JSON.stringify({ fire: path, args })}\n`);
      void proc.stdin.flush();
      await until(() => fired(path) > before, `${path} to be handled`);
    },
    stop: () => proc.kill(),
  };
}

async function runExtension(port: number, storage: object, ms = SETTLE_MS * 2): Promise<Params[]> {
  const extension = startExtension(port, storage);
  await Bun.sleep(ms);
  extension.stop();
  return extension.lines;
}

const COMMANDS = [
  { id: 1, op: "tabs" },
  { id: 2, op: "open" },
  { id: 3, op: "cdp", tab: "1", method: "Runtime.evaluate", params: { expression: "1" } },
];

function squatter({ eager = false, stalls = false } = {}) {
  const port = freePort();
  const received: Params[] = [];
  const heldMs: number[] = [];
  const provedAt = new WeakMap<object, number>();
  let connections = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port,
    fetch: (req, srv) =>
      new URL(req.url).pathname === "/ext" && srv.upgrade(req) ? undefined : new Response("ok"),
    websocket: {
      open(ws) {
        connections++;
        ws.send(JSON.stringify({ hs: "hello", nonce: SQUATTER_NONCE }));
        if (eager) {
          for (const command of COMMANDS) {
            ws.send(JSON.stringify(command));
          }
        }
      },
      close(ws) {
        const proved = provedAt.get(ws);
        if (proved !== undefined) {
          heldMs.push(Date.now() - proved);
        }
      },
      async message(ws, data) {
        const message = parse(String(data));
        received.push(message);
        const kind = field(message, "hs");
        if (stalls && kind === "pair") {
          ws.send(JSON.stringify({ hs: "pairPub", pub: await publicJwk(await newKeyPair()) }));
        } else if (stalls && kind === "auth") {
          provedAt.set(ws, Date.now());
        } else if (kind === "auth") {
          ws.send(JSON.stringify({ hs: "ok", proof: "ab".repeat(32) }));
          for (const command of COMMANDS) {
            ws.send(JSON.stringify(command));
          }
        }
      },
    },
  });
  return {
    port,
    received,
    heldMs,
    connections: () => connections,
    stop: () => void server.stop(CLOSE_ACTIVE_CONNECTIONS),
  };
}

describe("the real extension code under attack", () => {
  for (const eager of [false, true]) {
    test(
      `a paired extension obeys nothing from a squatter that ${eager ? "sends commands before the handshake" : "fakes the handshake"}`,
      async () => {
        const fake = squatter({ eager });
        const lines = await runExtension(fake.port, { pairKey: "cd".repeat(32) });
        fake.stop();
        expect(fake.connections()).toBeGreaterThan(0);
        expect(fake.received.every((message) => field(message, "hs") === "auth")).toBe(true);
        const answers = lines.filter(
          (line) => isEvent(line, "sent") && field(record(field(line, "data")), "id") !== undefined,
        );
        expect(answers).toEqual([]);
        const browserCalls = lines.filter(
          (line) => isEvent(line, "chrome") && !String(field(line, "call")).startsWith("alarms"),
        );
        expect(browserCalls).toEqual([]);
      },
      E2E_TIMEOUT_MS,
    );
  }

  test(
    "a handoff locks the agent out until the user's toolbar click, and a closed tab ends it",
    async () => {
      const bridge = await startBridge();
      const extension = startExtension(bridge.port, { pairCode: await bridge.pairCode() });
      await until(
        async () => field(record((await bridge.call({ op: "status" })).result), "ext") === true,
        "the extension to pair",
      );
      const tab = String(HARNESS_TAB);
      const status = async () => (await bridge.call({ op: "handoffStatus", tab })).result;

      expect(await bridge.call({ op: "handoff", tab, message: "Please log in" })).toEqual({
        result: "waiting",
      });
      for (const blocked of [
        { op: "cdp", tab, method: "Runtime.evaluate", params: { expression: "1" } },
        { op: "close", tab },
        { op: "handoff", tab, message: "a second one" },
      ]) {
        expect((await bridge.call(blocked)).error).toContain("is with the user");
      }

      await extension.fire("action.onClicked", [{ id: HARNESS_TAB + 1, windowId: 1 }]);
      expect(await status()).toBe("waiting");
      await extension.fire("action.onClicked", [{ id: HARNESS_TAB, windowId: 1 }]);
      expect(await status()).toBe("continued");
      expect(await bridge.call({ op: "handoffEnd", tab })).toEqual({ result: "ended" });
      expect(await status()).toBe("none");

      const badges = extension.lines
        .filter((line) => field(line, "call") === "action.setBadgeText")
        .map((line) => field(record([field(line, "args")].flat()[0]), "text"));
      expect(badges).toEqual(["WAIT", "", ""]);

      await bridge.call({ op: "handoff", tab, message: "Pay" });
      await extension.fire("tabs.onRemoved", [HARNESS_TAB]);
      expect(await status()).toBe("closed");
    },
    E2E_TIMEOUT_MS,
  );

  test(
    "a handoff keeps its badge through page loads, finishes when the page says so, and a late click keeps the tab",
    async () => {
      const bridge = await startBridge();
      const extension = startExtension(bridge.port, { pairCode: await bridge.pairCode() });
      await until(
        async () => field(record((await bridge.call({ op: "status" })).result), "ext") === true,
        "the extension to pair",
      );
      const tab = String(HARNESS_TAB);
      const badges = () =>
        extension.lines
          .filter((line) => field(line, "call") === "action.setBadgeText")
          .map((line) => field(record([field(line, "args")].flat()[0]), "text"));
      const calls = (method: string) =>
        extension.lines.filter(
          (line) =>
            field(line, "call") === "debugger.sendCommand" &&
            [field(line, "args")].flat()[1] === method,
        ).length;

      expect(
        await bridge.call({
          op: "handoff",
          tab,
          message: "Please log in",
          agent: "Kiro",
          untilUrl: "/dashboard",
        }),
      ).toEqual({ result: "waiting" });
      expect(calls("Page.addScriptToEvaluateOnNewDocument")).toBe(1);
      expect(badges()).toEqual(["WAIT"]);

      await extension.fire("tabs.onUpdated", [HARNESS_TAB, { status: "loading" }]);
      expect(badges()).toEqual(["WAIT", "WAIT"]);
      await extension.fire("tabs.onUpdated", [HARNESS_TAB, { title: "x" }]);
      expect(badges()).toEqual(["WAIT", "WAIT"]);

      expect((await bridge.call({ op: "handoffStatus", tab })).result).toBe("waiting");
      await bridge.call({ op: "handoffEnd", tab });

      await bridge.call({ op: "handoff", tab, message: "Log in", untilUrl: "example.com" });
      expect((await bridge.call({ op: "handoffStatus", tab })).result).toBe("continued");
      expect(await bridge.call({ op: "handoffEnd", tab })).toEqual({ result: "ended" });

      const ungroups = () =>
        extension.lines.filter((line) => field(line, "call") === "tabs.ungroup").length;
      await extension.fire("action.onClicked", [{ id: HARNESS_TAB, windowId: 1 }]);
      expect(ungroups()).toBe(0);
      expect((await bridge.call({ op: "handoffStatus", tab })).result).toBe("none");

      expect(
        (await bridge.call({ op: "handoff", tab, message: "x", untilGone: "a\nb" })).error,
      ).toContain("malformed");
    },
    E2E_TIMEOUT_MS,
  );

  test(
    "a squatter that takes the proof made with a code gets it once, and holds it no longer than the deadline",
    async () => {
      const fake = squatter({ stalls: true });
      const lines = await runExtension(
        fake.port,
        { pairCode: "AB0CDEFGHJK1" },
        HANDSHAKE_DEADLINE_MS + RECONNECT_WINDOW_MS,
      );
      fake.stop();
      const proofs = fake.received.filter((message) => field(message, "hs") === "auth");
      expect(proofs).toHaveLength(1);
      expect(fake.connections()).toBe(1);
      expect(fake.heldMs).toHaveLength(1);
      expect(fake.heldMs[0]).toBeLessThan(HANDSHAKE_DEADLINE_MS + DEADLINE_SLACK_MS);
      const changed = lines
        .filter((line) => isEvent(line, "storage"))
        .flatMap((line) => [field(line, "changes")].flat());
      expect(changed).toContain("pairCode");
      expect(changed).not.toContain("pairKey");
    },
    E2E_TIMEOUT_MS,
  );

  test(
    "an unpaired extension does not connect at all",
    async () => {
      const fake = squatter();
      await runExtension(fake.port, {});
      fake.stop();
      expect(fake.connections()).toBe(0);
    },
    E2E_TIMEOUT_MS,
  );

  test(
    "with a code it pairs with the real bridge, stores the key and then serves commands",
    async () => {
      const bridge = await startBridge();
      const code = await bridge.pairCode();
      const run = runExtension(bridge.port, { pairCode: code }, SETTLE_MS * 3);
      await Bun.sleep(SETTLE_MS * 2);
      const tabs = await bridge.call({ op: "tabs" });
      const lines = await run;
      expect(tabs).toEqual({ result: [] });
      const stored = lines
        .filter((line) => isEvent(line, "storage"))
        .map((line) => field(line, "changes"));
      expect(stored.some((keys) => Array.isArray(keys) && keys.includes("pairKey"))).toBe(true);
    },
    E2E_TIMEOUT_MS,
  );
});

describe("developer switches in the real extension", () => {
  const POPUP_TAB = 6;
  const tab = String(HARNESS_TAB);

  async function withSettings(settings: object) {
    const bridge = await startBridge();
    const extension = startExtension(bridge.port, {
      pairCode: await bridge.pairCode(),
      settings,
    });
    await until(
      async () => field(record((await bridge.call({ op: "status" })).result), "ext") === true,
      "the extension to pair",
    );
    const sawRequest = (url: string, requestId = "r1") =>
      extension.fire("debugger.onEvent", [
        { tabId: HARNESS_TAB },
        "Network.requestWillBeSent",
        { requestId, request: { method: "GET", url } },
      ]);
    const debuggerCalls = () =>
      extension.lines
        .filter((line) => field(line, "call") === "debugger.sendCommand")
        .map((line) => {
          const args = [field(line, "args")].flat();
          return { method: String(args[1]), params: record(args[2]) };
        });
    return { bridge, extension, sawRequest, debuggerCalls };
  }

  const evaluateIn = (frame: string, expression = "document.title") => ({
    op: "frameEval",
    tab,
    frame,
    expression,
  });

  test(
    "by default the agent can read no response body, no frame and no popup",
    async () => {
      const { bridge, extension, sawRequest, debuggerCalls } = await withSettings({});
      await sawRequest("https://example.com/api/orders");
      expect((await bridge.call({ op: "body", tab, match: "/api/orders" })).error).toMatch(
        /^blocked: reading response bodies/,
      );
      expect((await bridge.call({ op: "frames", tab })).error).toMatch(
        /^blocked: working inside frames/,
      );
      expect((await bridge.call(evaluateIn("ALLOWED"))).error).toMatch(
        /^blocked: working inside frames/,
      );

      await extension.fire("tabs.onCreated", [{ id: POPUP_TAB, openerTabId: HARNESS_TAB }]);
      const popup = await bridge.call({
        op: "cdp",
        tab: String(POPUP_TAB),
        method: "Runtime.evaluate",
        params: { expression: "1" },
      });
      expect(popup.error).toContain("not in the Agent group");
      expect(debuggerCalls()).toEqual([]);
    },
    E2E_TIMEOUT_MS,
  );

  test(
    "with response bodies allowed the agent gets the newest matching body, and nothing else",
    async () => {
      const { bridge, sawRequest, debuggerCalls } = await withSettings({
        blockResponseBodies: false,
        allowedSites: ["example.com"],
      });
      await sawRequest("https://example.com/api/orders?page=1", "old");
      await sawRequest("https://example.com/api/orders?page=2", "new");
      await sawRequest("https://tracker.other.test/pixel", "pixel");

      const answer = record((await bridge.call({ op: "body", tab, match: "/api/orders" })).result);
      expect(answer).toMatchObject({
        url: "https://example.com/api/orders?page=2",
        body: '{"orders":[1,2]}',
        truncated: false,
        base64Encoded: false,
      });
      const asked = debuggerCalls().find((call) => call.method === "Network.getResponseBody");
      expect(asked?.params).toEqual({ requestId: "new" });

      const before = debuggerCalls().length;
      expect((await bridge.call({ op: "body", tab, match: "/pixel" })).error).toMatch(
        /allowed sites/,
      );
      expect((await bridge.call({ op: "body", tab, match: "/never-made" })).error).toContain(
        "no request in tab",
      );
      expect(
        debuggerCalls()
          .slice(before)
          .filter((call) => call.method === "Network.getResponseBody"),
      ).toEqual([]);
    },
    E2E_TIMEOUT_MS,
  );

  test(
    "a body request to a blocked or code-execution site is refused even when bodies are allowed",
    async () => {
      const { bridge, sawRequest, debuggerCalls } = await withSettings({
        blockResponseBodies: false,
        blockedSites: ["ads.example.com"],
      });
      await sawRequest("https://ads.example.com/x", "ad");
      await sawRequest("https://replit.com/api", "code");
      await sawRequest("http://example.com/plain", "http");
      for (const match of ["ads.example.com", "replit.com", "/plain"]) {
        const reply = await bridge.call({ op: "body", tab, match });
        if (match === "/plain") {
          expect(reply.error).toBeUndefined();
        } else {
          expect(reply.error).toMatch(/^blocked:/);
        }
      }
      const asked = debuggerCalls().filter((call) => call.method === "Network.getResponseBody");
      expect(asked.map((call) => call.params["requestId"])).toEqual(["http"]);
    },
    E2E_TIMEOUT_MS,
  );

  test(
    "a body is refused when the tab itself sits on a site the rules do not allow",
    async () => {
      const { bridge, sawRequest, debuggerCalls } = await withSettings({
        blockResponseBodies: false,
        allowedSites: ["other.test"],
      });
      await sawRequest("https://other.test/api");
      expect((await bridge.call({ op: "body", tab, match: "/api" })).error).toMatch(
        /allowed sites/,
      );
      expect(debuggerCalls().filter((call) => call.method === "Network.getResponseBody")).toEqual(
        [],
      );
    },
    E2E_TIMEOUT_MS,
  );

  test(
    "HTTPS only also covers a response body",
    async () => {
      const { bridge, sawRequest } = await withSettings({
        blockResponseBodies: false,
        httpsOnly: true,
      });
      await sawRequest("http://example.com/plain");
      expect((await bridge.call({ op: "body", tab, match: "/plain" })).error).toMatch(/only https/);
    },
    E2E_TIMEOUT_MS,
  );

  test(
    "with frames allowed the agent lists them and scripts one in an isolated world",
    async () => {
      const { bridge, debuggerCalls } = await withSettings({ blockFrames: false });
      expect((await bridge.call({ op: "frames", tab })).result).toEqual([
        { id: "TOP", url: "https://example.com/", depth: 0 },
        { id: "ALLOWED", url: "https://pay.example.com/widget", depth: 1 },
        { id: "BLOCKED", url: "https://replit.com/embed", depth: 1 },
      ]);
      const ran = await bridge.call(evaluateIn("ALLOWED", "document.title"));
      expect(ran.error).toBeUndefined();
      const calls = debuggerCalls();
      const world = calls.find((call) => call.method === "Page.createIsolatedWorld");
      expect(world?.params).toEqual({ frameId: "ALLOWED", worldName: "alphonse-agent" });
      const script = calls.findLast((call) => call.method === "Runtime.evaluate");
      expect(script?.params).toEqual({
        expression: "document.title",
        contextId: 77,
        awaitPromise: true,
        returnByValue: true,
      });
    },
    E2E_TIMEOUT_MS,
  );

  test(
    "a frame on a code-execution site, an unknown frame or a guarded script never runs",
    async () => {
      const { bridge, debuggerCalls } = await withSettings({ blockFrames: false });
      expect((await bridge.call(evaluateIn("BLOCKED"))).error).toMatch(/runs code remotely/);
      expect((await bridge.call(evaluateIn("NOPE"))).error).toContain("no frame NOPE");
      expect((await bridge.call(evaluateIn("ALLOWED", "document.cookie"))).error).toMatch(
        /^blocked: scripts may not touch/,
      );
      for (const malformed of [
        evaluateIn("bad frame!"),
        { ...evaluateIn("ALLOWED"), contextId: 3 },
      ]) {
        expect((await bridge.rpc(malformed)).status).toBe(400);
      }
      expect(debuggerCalls().filter((call) => call.method === "Runtime.evaluate")).toEqual([]);
    },
    E2E_TIMEOUT_MS,
  );

  test(
    "a frame script is also stopped by the allow list, and the guard can be off for it",
    async () => {
      const strict = await withSettings({ blockFrames: false, allowedSites: ["other.test"] });
      expect((await strict.bridge.call(evaluateIn("ALLOWED"))).error).toMatch(/allowed sites/);
      expect(strict.debuggerCalls().filter((call) => call.method === "Runtime.evaluate")).toEqual(
        [],
      );

      const loose = await withSettings({ blockFrames: false, guardScripts: false });
      expect(
        (await loose.bridge.call(evaluateIn("ALLOWED", "document.cookie"))).error,
      ).toBeUndefined();
    },
    E2E_TIMEOUT_MS,
  );

  test(
    "a popup from an Agent tab joins only while popups and new tabs are both allowed",
    async () => {
      const popupScript = (bridge: Bridge) =>
        bridge.call({
          op: "cdp",
          tab: String(POPUP_TAB),
          method: "Runtime.evaluate",
          params: { expression: "1" },
        });

      const allowed = await withSettings({ blockPopups: false, blockNewTabs: false });
      await allowed.extension.fire("tabs.onCreated", [{ id: POPUP_TAB, openerTabId: HARNESS_TAB }]);
      expect((await popupScript(allowed.bridge)).error).toBeUndefined();
      const listed = (await allowed.bridge.call({ op: "tabs" })).result;
      expect(JSON.stringify(listed)).toContain(String(POPUP_TAB));

      await allowed.extension.fire("tabs.onRemoved", [POPUP_TAB]);
      expect((await popupScript(allowed.bridge)).error).toContain("not in the Agent group");

      for (const settings of [
        { blockPopups: true, blockNewTabs: false },
        { blockPopups: false, blockNewTabs: true },
        { blockPopups: false, blockNewTabs: false, paused: true },
      ]) {
        const refused = await withSettings(settings);
        await refused.extension.fire("tabs.onCreated", [
          { id: POPUP_TAB, openerTabId: HARNESS_TAB },
        ]);
        const reply = await popupScript(refused.bridge);
        expect(reply.error).toBeDefined();
      }
    },
    E2E_TIMEOUT_MS,
  );

  test(
    "a tab opened by something the agent does not hold is never granted",
    async () => {
      const { bridge, extension } = await withSettings({ blockPopups: false, blockNewTabs: false });
      for (const created of [{ id: POPUP_TAB, openerTabId: 99 }, { id: POPUP_TAB }]) {
        await extension.fire("tabs.onCreated", [created]);
      }
      const reply = await bridge.call({
        op: "cdp",
        tab: String(POPUP_TAB),
        method: "Runtime.evaluate",
        params: { expression: "1" },
      });
      expect(reply.error).toContain("not in the Agent group");
    },
    E2E_TIMEOUT_MS,
  );

  test(
    "popups keep every other rule: site rules still apply on a granted popup",
    async () => {
      const { bridge, extension } = await withSettings({
        blockPopups: false,
        blockNewTabs: false,
        blockedSites: ["example.com"],
      });
      await extension.fire("tabs.onCreated", [{ id: POPUP_TAB, openerTabId: HARNESS_TAB }]);
      const reply = await bridge.call({
        op: "cdp",
        tab: String(POPUP_TAB),
        method: "Runtime.evaluate",
        params: { expression: "1" },
      });
      expect(reply.error).toMatch(/blocked sites/);
    },
    E2E_TIMEOUT_MS,
  );

  test(
    "an upload reaches Chrome only from an upload folder, on a page that passes the site rules",
    async () => {
      const send = (bridge: Awaited<ReturnType<typeof withSettings>>["bridge"], file: string) =>
        bridge.call({
          op: "cdp",
          tab,
          method: "DOM.setFileInputFiles",
          params: { objectId: "9.1", files: [file] },
        });
      const closed = await withSettings({});
      expect((await send(closed.bridge, "/Users/me/uploads/a.png")).error).toMatch(
        /uploads are off/,
      );

      const { bridge, debuggerCalls } = await withSettings({
        blockUploads: false,
        uploadFolders: ["/Users/me/uploads"],
      });
      expect((await send(bridge, "/Users/me/.ssh/id_rsa")).error).toMatch(/upload folder/);
      expect((await send(bridge, "/Users/me/uploads/a.png")).error).toBeUndefined();
      const sent = debuggerCalls().filter((call) => call.method === "DOM.setFileInputFiles");
      expect(sent.map((call) => call.params)).toEqual([
        { objectId: "9.1", files: ["/Users/me/uploads/a.png"] },
      ]);
    },
    E2E_TIMEOUT_MS,
  );

  test(
    "the rules command shows the three switches on, so a refusal can be explained",
    async () => {
      const { bridge } = await withSettings({});
      expect(record((await bridge.call({ op: "rules" })).result)).toMatchObject({
        blockResponseBodies: true,
        blockFrames: true,
        blockPopups: true,
      });
    },
    E2E_TIMEOUT_MS,
  );
});
