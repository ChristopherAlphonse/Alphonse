import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..", "..");
const project = realpathSync(mkdtempSync(join(tmpdir(), "hook-test-")));
mkdirSync(join(project, ".planning", "alphonse"), { recursive: true });
writeFileSync(join(project, ".planning", "alphonse", "config.json"), '{"harness":"claude"}');
const env = { ...process.env, ALPHONSE_ROOT: project };
const install = Bun.spawnSync(["bun", join(root, "bin", "tick.ts"), "install", "claude"], {
  env,
  cwd: project,
});
if (install.exitCode !== 0) {
  throw new Error(install.stderr.toString());
}

const settings = JSON.parse(readFileSync(join(project, ".claude", "settings.local.json"), "utf8"));
const command: string = settings.hooks.PreToolUse[0].hooks[0].command;
const rulesFile = join(project, ".claude", "hooks", "alphonse-guard.json");

function hook(
  tool: string,
  input: Record<string, unknown>,
  path = process.env["PATH"] ?? "",
  agent?: string,
) {
  const event = JSON.stringify({
    tool_name: tool,
    tool_input: input,
    cwd: project,
    agent_type: agent,
  });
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

test("agents may create branches and rebase, but not switch, merge, checkout or force-push", () => {
  for (const ok of ["git branch feature/x", "git rebase main"]) {
    expect(hook("Bash", { command: ok }).exitCode).toBe(0);
  }
  for (const no of [
    "git merge x",
    "git checkout x",
    "git switch feature/x",
    "git switch -c feature/y",
    "git push --force origin x",
    "git -C . rebase main",
  ]) {
    expect(hook("Bash", { command: no }).exitCode).toBe(2);
  }
});

test("the installed hook approves a git read in another folder, which has no allow rule", () => {
  const rules: string[] = settings.permissions.allow;
  expect(rules.filter((rule) => rule.startsWith("Bash(git -C"))).toEqual([]);
  const read = hook("Bash", { command: "git -C wt status --short" });
  expect(read.exitCode).toBe(0);
  expect(JSON.parse(read.stdout.toString()).hookSpecificOutput).toMatchObject({
    hookEventName: "PreToolUse",
    permissionDecision: "allow",
  });
  expect(hook("Bash", { command: "git status" }).stdout.toString()).toBe("");
  const withOption = hook("Bash", { command: "git -C wt -c core.fsmonitor=x status" });
  expect(withOption.exitCode).toBe(2);
  expect(withOption.stdout.toString()).toBe("");
});

test("the installed hook blocks when it times out and refuses PowerShell", () => {
  const [entry] = settings.hooks.PreToolUse;
  expect(entry.hooks[0].onFailure).toBe("block");
  expect(entry.matcher.split("|")).toContain("PowerShell");
  expect(hook("PowerShell", { command: "ls" }).exitCode).toBe(2);
});

test("a stage subagent writes only its own area, by tool or redirect; the orchestrator is not limited", () => {
  const path = process.env["PATH"];
  const inJobs = join(project, ".planning", "alphonse", "jobs", "j1", "notes.md");
  const inWorktree = join(project, ".worktrees", "j1", "a.ts");
  const inCheckout = join(project, "a.ts");
  const write = (file: string, agent?: string) =>
    hook("Write", { file_path: file }, path, agent).exitCode;
  expect(write(inWorktree, "alphonse-build")).toBe(0);
  expect(write(inCheckout, "alphonse-build")).toBe(2);
  expect(write(inJobs, "alphonse-explore")).toBe(0);
  expect(write(inWorktree, "alphonse-explore")).toBe(2);
  expect(hook("Bash", { command: `echo x > ${inCheckout}` }, path, "alphonse-build").exitCode).toBe(
    2,
  );
  expect(write(inCheckout)).toBe(0);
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
