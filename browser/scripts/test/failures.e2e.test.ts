import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bridgeFailure, ExtensionRefusal, TargetMissing, valueOf } from "../client/client.ts";
import { PROTOCOL_VERSION } from "../shared/config.ts";
import { field, record } from "../shared/util.ts";

const BROWSE = join(import.meta.dir, "..", "browse.ts");
const E2E_TIMEOUT_MS = 15_000;
const TAB = "5";
const CLOSE_ACTIVE_CONNECTIONS = true;

describe("bridgeFailure", () => {
  test("a blocked: answer is a refusal of kind blocked, message unchanged", () => {
    const error = bridgeFailure("blocked: the user paused agent access");
    expect(error).toBeInstanceOf(ExtensionRefusal);
    expect(error).toMatchObject({
      kind: "blocked",
      message: "blocked: the user paused agent access",
    });
  });

  test("an unknown op from an older extension is a refusal with the reload hint", () => {
    const error = bridgeFailure("refused: unknown op tour");
    expect(error).toBeInstanceOf(ExtensionRefusal);
    expect(error).toMatchObject({ kind: "refused" });
    expect(error.message).toStartWith("refused: unknown op tour. The extension is older");
  });

  test("any other answer is a plain Error, not a refusal", () => {
    const error = bridgeFailure("extension not connected");
    expect(error).not.toBeInstanceOf(ExtensionRefusal);
    expect(error.message).toBe("extension not connected");
  });
});

describe("valueOf", () => {
  const thrown = (description: string) => () =>
    valueOf({ result: {}, exceptionDetails: { exception: { description } } });

  test("a missing target is TargetMissing, as Chrome reports it and bare", () => {
    expect(thrown("Error: no match for #nav\n    at <anonymous>:1:60")).toThrow(TargetMissing);
    expect(thrown("no match for @3")).toThrow(TargetMissing);
  });

  test("any other page failure is a plain Error", () => {
    expect(thrown("SyntaxError: '#a b[' is not a valid selector")).not.toThrow(TargetMissing);
    expect(thrown("SyntaxError: '#a b[' is not a valid selector")).toThrow("not a valid selector");
  });
});

const servers: ReturnType<typeof Bun.serve>[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) {
    void server.stop(CLOSE_ACTIVE_CONNECTIONS);
  }
});

function fakeBridge(error: string) {
  const intents: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const call = record(await request.json());
      const op = field(call, "op");
      if (op === "status") {
        return Response.json({ result: { version: PROTOCOL_VERSION, ext: true, keyId: "k" } });
      }
      const action = field(call, "action");
      if (op === "intent" && typeof action === "string") {
        intents.push(action);
      }
      return Response.json({ error });
    },
  });
  servers.push(server);
  const state = mkdtempSync(join(tmpdir(), "browse-failures-"));
  writeFileSync(join(state, "bridge.pid"), String(process.pid));
  writeFileSync(join(state, "bridge.token"), "token");
  const env = { ...process.env, BROWSE_BRIDGE_PORT: String(server.port), BROWSE_STATE: state };
  return { env, intents };
}

async function click(env: Record<string, string | undefined>) {
  const proc = Bun.spawn([process.execPath, BROWSE, "click", TAB, "#save"], {
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr };
}

describe("a command the extension turns down", () => {
  test(
    "a blocked: refusal is neither logged as a fault nor announced as a failure",
    async () => {
      const bridge = fakeBridge("blocked: the user paused agent access");

      const { stdout, stderr } = await click(bridge.env);

      expect(stderr.trim()).toBe("error: blocked: the user paused agent access");
      expect(stdout).not.toContain("activity log:");
      expect(stdout).not.toContain("overlay not shown:");
      expect(bridge.intents.filter((action) => action.startsWith("failed:"))).toEqual([]);
    },
    E2E_TIMEOUT_MS,
  );

  test(
    "any other failure is logged and announced on the page",
    async () => {
      const bridge = fakeBridge("tab 5 is gone");

      const { stdout, stderr } = await click(bridge.env);

      expect(stderr.trim()).toBe("error: tab 5 is gone");
      expect(stdout).toContain("activity log: tab 5 is gone");
      expect(bridge.intents).toContain("failed: tab 5 is gone");
    },
    E2E_TIMEOUT_MS,
  );
});
