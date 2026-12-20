import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatStop } from "../cli/format.ts";

const BROWSE = join(import.meta.dir, "..", "browse.ts");
const STARTUP_POLLS = 100;
const POLL_MS = 50;
const E2E_TIMEOUT_MS = 15_000;
const CLOSE_ACTIVE_CONNECTIONS = true;

const running: ReturnType<typeof Bun.spawn>[] = [];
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

const answers = (port: number) =>
  fetch(`http://127.0.0.1:${port}/ping`).then(
    (reply) => reply.ok,
    () => false,
  );

function isolatedEnv() {
  const port = freePort();
  const state = mkdtempSync(join(tmpdir(), "browse-stop-"));
  return {
    port,
    state,
    env: { ...process.env, BROWSE_BRIDGE_PORT: String(port), BROWSE_STATE: state },
  };
}

async function browse(env: Record<string, string | undefined>, ...args: string[]) {
  const proc = Bun.spawn([process.execPath, BROWSE, ...args], {
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout: stdout.trim(), stderr: stderr.trim(), code };
}

test(
  "stop ends a running bridge, removes its PID file, and its process exits",
  async () => {
    const { port, state, env } = isolatedEnv();
    const bridge = Bun.spawn([process.execPath, BROWSE, "bridge"], {
      env,
      stdout: "ignore",
      stderr: "ignore",
    });
    running.push(bridge);
    for (let poll = 0; poll < STARTUP_POLLS && !(await answers(port)); poll++) {
      await Bun.sleep(POLL_MS);
    }
    expect(await answers(port)).toBe(true);

    const { stdout, code } = await browse(env, "stop");

    expect(code).toBe(0);
    expect(stdout).toContain(`bridge stopped (pid ${bridge.pid})`);
    await bridge.exited;
    expect(await answers(port)).toBe(false);
    expect(existsSync(join(state, "bridge.pid"))).toBe(false);
  },
  E2E_TIMEOUT_MS,
);

test(
  "stop with no bridge running says so and does not start one",
  async () => {
    const { port, env } = isolatedEnv();

    const { stdout, code } = await browse(env, "stop");

    expect(code).toBe(0);
    expect(stdout).toBe("no bridge running");
    expect(await answers(port)).toBe(false);
  },
  E2E_TIMEOUT_MS,
);

test("formatStop names the pid it stopped, and the one it left running", () => {
  const PID = 4242;
  const PID_FILE = "/state/bridge.pid";
  expect(formatStop({ status: "already-stopped" }, PID_FILE)).toBe("no bridge running");
  expect(formatStop({ status: "stopped", pid: PID }, PID_FILE)).toStartWith(
    `bridge stopped (pid ${PID})`,
  );
  expect(formatStop({ status: "not-responding", pid: PID }, PID_FILE)).toBe(
    `no bridge answering on this port; left process ${PID} from ${PID_FILE} running`,
  );
});
