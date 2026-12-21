import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

// oxlint-disable-next-line typescript/no-explicit-any -- the driver prints many differently shaped results
type Out = Record<string, any>;

// A stand-in claude: logs the flags the board passed, then prints FAKE_REPLY or fails as signed out.
const FAKE_CLAUDE = `#!/bin/sh
cat > /dev/null
prev=""; line=""
for a in "$@"; do
  case "$prev" in --model|--effort|--resume) line="$line $prev=$a";; esac
  prev="$a"
done
echo "$line" >> "$FAKE_LOG"
if [ -n "$FAKE_AUTH" ]; then echo "Not logged in" >&2; exit 1; fi
printf '%s' "$FAKE_REPLY"
`;

let root = "";
let out: Out = {};

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "board-engines-"));
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "claude"), FAKE_CLAUDE);
  chmodSync(join(bin, "claude"), 0o755);
  mkdirSync(join(root, ".planning", "alphonse"), { recursive: true });
  writeFileSync(
    join(root, ".planning", "alphonse", "config.json"),
    JSON.stringify({
      engines: ["kiro", "bogus", "claude"],
      compact_at: 50,
      compact_window: 1000,
      sandbox: { enabled: false },
    }),
  );
  const run = Bun.spawn([process.execPath, join(import.meta.dir, "drive.ts")], {
    cwd: root,
    env: {
      ...process.env,
      ALPHONSE_ROOT: root,
      FAKE_LOG: join(root, "calls.log"),
      PATH: `${bin}${delimiter}${process.env["PATH"] ?? ""}`,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([
    new Response(run.stdout).text(),
    new Response(run.stderr).text(),
  ]);
  expect(await run.exited, stderr).toBe(0);
  out = JSON.parse(stdout.trim().split("\n").at(-1) ?? "");
}, 30_000);
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("enabledEngines keeps known engines from config, in the registry's order", () => {
  expect(out["enabled"]).toEqual(["claude", "kiro"]);
});

test("compact limits cap the threshold from config and scale it by the window", () => {
  expect(out["limits"]).toEqual({ at: 500, window: 1000 });
  expect(out["setting"]).toEqual({ auto_compact: true, compact_at: 50 });
});

test("setAutoCompact flips the setting and keeps the other config keys", () => {
  expect(out["settingOff"].auto_compact).toBe(false);
  expect(out["configAfterOff"]).toEqual({
    engines: ["kiro", "bogus", "claude"],
    compact_at: 50,
    compact_window: 1000,
    sandbox: { enabled: false },
    auto_compact: false,
  });
  expect(out["settingOn"].auto_compact).toBe(true);
});

test("runAgent returns exit code, stdout and stderr", () => {
  expect(out["runOk"]).toEqual({ code: 0, out: "hi\n", err: "oops\n" });
  expect(out["runFail"]).toEqual({ code: 3, out: "", err: "boom\n" });
});

test("a sign-in failure blocks that engine, and only that engine, until the block file is removed", () => {
  expect(out["runAuth"].code).toBe(1);
  expect(out["blockWritten"]).toBe(true);
  expect(out["blocked"].auth).toBe(true);
  expect(out["blocked"].message).toEndWith("auth-kiro.block");
  expect(out["otherEngineStillRuns"]).toBe("fine\n");
});

test("an ordinary failure does not block the engine", () => {
  expect(out["noBlockAfterPlainFailure"]).toBe(false);
});

test("a second agent while one runs is refused as busy", () => {
  expect(out["busy"]).toEqual({ auth: false, busy: true, message: "" });
});

test("ask refuses an unknown board, a disabled engine and a bad model name", () => {
  expect(out["noBoard"]).toEqual({ error: "no board 'nope'" });
  expect(out["notEnabled"].error).toContain("opencode is not enabled");
  expect(out["badModel"]).toEqual({ error: "bad model name 'a b'" });
});

test("ask returns the answer, the new session and how full the context is", () => {
  expect(out["first"]).toEqual({ answer: "hello", session: "s1", context_pct: 10 });
  expect(out["second"]).toEqual({ answer: "again", session: "s2", context_pct: 60 });
});

test("ask compacts a chat past the threshold: it summarises, then restarts without --resume", () => {
  expect(out["compacted"].answer).toStartWith("Compacted the earlier chat");
  expect(out["compacted"].answer).toEndWith("summary");
  expect(out["calls"]).toEqual([
    "",
    " --resume=s1",
    " --model=haiku --effort=low --resume=s2",
    "",
    " --model=haiku --effort=low",
    " --model=opus --effort=high",
  ]);
});

test("ask ignores an effort level it does not know", () => {
  expect(out["calls"][1]).not.toContain("--effort");
});

test("ask tells the user to sign in again, and names the file to delete", () => {
  expect(out["authFirst"].error).toBe("Not logged in");
  expect(out["authSecond"].error).toContain("claude needs you to sign in again");
  expect(out["authSecond"].error).toMatch(/rm .*auth-claude\.block$/);
});

test("kiro parse returns the finished run and remembers its session", () => {
  expect(out["kiroOk"]).toEqual({ answer: "ok", counted: " ok \n", session: "k1" });
  expect(out["kiroStored"]).toBe("k1");
});

test("kiro parse reads the last runFinished event", () => {
  expect(out["kiroLastWins"]).toEqual({ answer: "new", counted: "new", session: "k3" });
});

test("kiro parse reports a failed run and forgets the stored session", () => {
  expect(out["kiroFailed"]).toEqual({ error: "it broke" });
  expect(out["kiroClearedAfterFail"]).toBe("");
});

test("kiro parse falls back to stderr or the raw output when there is no finished run", () => {
  expect(out["kiroNoEvent"]).toEqual({ error: "garbage" });
  expect(out["kiroExitText"]).toEqual({ error: "stderr text" });
  expect("error" in out["kiroEmptyAnswer"]).toBe(true);
});
