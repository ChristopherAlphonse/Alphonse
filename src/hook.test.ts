import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const project = realpathSync(mkdtempSync(join(tmpdir(), "hook-test-")));
mkdirSync(join(project, ".planning", "alphonse"), { recursive: true });
writeFileSync(join(project, ".planning", "alphonse", "config.json"), '{"harness":"claude"}');
const env = { ...process.env, ALPHONSE_ROOT: project };
const install = Bun.spawnSync(["python3", join(root, "bin", "tick"), "install", "claude"], {
  env,
  cwd: project,
});
if (install.exitCode !== 0) throw new Error(install.stderr.toString());

const settings = JSON.parse(readFileSync(join(project, ".claude", "settings.local.json"), "utf8"));
const command: string = settings.hooks.PreToolUse[0].hooks[0].command;
const rulesFile = join(project, ".claude", "hooks", "alphonse-guard.json");

function hook(tool: string, input: Record<string, unknown>, path = process.env["PATH"] ?? "") {
  const event = JSON.stringify({ tool_name: tool, tool_input: input, cwd: project });
  return Bun.spawnSync(["/bin/sh", "-c", command], {
    stdin: new TextEncoder().encode(event),
    env: { ...env, PATH: path },
  });
}

test("the installed hook runs the TypeScript guard and no Python guard is written", () => {
  expect(command).toContain("alphonse-guard.ts");
  expect(Bun.file(join(project, ".claude", "hooks", "alphonse-guard.py")).size).toBe(0);
  expect(hook("Bash", { command: "ls -la" }).exitCode).toBe(0);
  expect(hook("Bash", { command: "git merge x" }).exitCode).toBe(2);
});

test("a missing bun blocks the call with exit 2, not 1", () => {
  const r = hook("Bash", { command: "ls -la" }, "/nonexistent");
  expect(r.exitCode).toBe(2);
  expect(r.stderr.toString()).toContain("bun is not on PATH");
});

test("a guard that crashes blocks with exit 2", () => {
  const r = hook("Bash", { command: "ls" }, process.env["PATH"] ?? "");
  expect(r.exitCode).toBe(0);
  const broken = Bun.spawnSync(
    ["/bin/sh", "-c", command.replace(rulesFile, "/no/such/rules.json")],
    {
      stdin: new TextEncoder().encode("{}"),
      env,
    },
  );
  expect(broken.exitCode).toBe(2);
});

// The Python guard is the oracle until Phase 7 deletes it.
test("the TypeScript guard matches the Python guard on every sample command", async () => {
  const rules: Record<string, string[]> = JSON.parse(readFileSync(rulesFile, "utf8"));
  const samples = [
    ...(rules["deny"] ?? []),
    ...(rules["ask"] ?? []),
    ...(rules["allow"] ?? []),
  ].map((r) => r.replaceAll("*", "x").trim());
  const wrap = [
    (c: string) => c,
    (c: string) => `ls && ${c}`,
    (c: string) => `${c} | cat`,
    (c: string) => `echo $(${c})`,
    (c: string) => `echo \`${c}\``,
    (c: string) => `${c} > out.txt`,
    (c: string) => `${c} -f`,
    (c: string) => `'${c}`,
    (c: string) => `FOO=1 ${c}`,
  ];
  const commands = [
    ...new Set([
      ...samples,
      ...samples.flatMap((s) => wrap.map((w) => w(s))),
      "git push -f",
      "git push origin +main",
      "find . -delete",
    ]),
  ];
  expect(commands.length).toBeGreaterThan(200);
  const events = [
    ...commands.map((c) => ({ tool_name: "Bash", tool_input: { command: c } })),
    ...[".env", "src/a.ts", ".claude/settings.local.json", "../x"].map((p) => ({
      tool_name: "Write",
      tool_input: { file_path: p },
    })),
  ];
  const exit = (cmd: string[], input: Uint8Array) =>
    Bun.spawn(cmd, { stdin: input, stdout: "ignore", stderr: "ignore" }).exited;
  const diffs: string[] = [];
  const check = async (e: (typeof events)[number]) => {
    const input = new TextEncoder().encode(JSON.stringify({ ...e, cwd: project }));
    const [ts, py] = await Promise.all([
      exit(["bun", join(root, "bin", "guard.ts"), rulesFile], input),
      exit(["python3", join(root, "bin", "guard"), rulesFile], input),
    ]);
    if (ts !== py) diffs.push(`${JSON.stringify(e.tool_input)}: ts=${ts} py=${py}`);
  };
  for (let i = 0; i < events.length; i += 16) await Promise.all(events.slice(i, i + 16).map(check));
  expect(diffs).toEqual([]);
}, 120_000);
