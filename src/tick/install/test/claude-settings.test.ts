import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { SETUP_HOOK_MARK } from "../../core/env.ts";
import { inRoot, makeRoot, removeRoot, src, type Result } from "../../test/fixture.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    removeRoot(root);
  }
});
const newRoot = () => {
  const root = makeRoot();
  roots.push(root);
  return root;
};

const SETTINGS = ".claude/settings.local.json";
const MANAGED = ".claude/hooks/alphonse-managed.json";
const read = (root: string, rel: string) => JSON.parse(readFileSync(join(root, rel), "utf8"));
const write = (root: string, rel: string, text: string) => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
};

const guardHook = (command: string) => ({
  matcher: "Bash",
  hooks: [{ type: "command", command }],
});
const ours = (extra: { allow?: string[]; deny?: string[]; hooks?: object[] } = {}) => ({
  permissions: {
    deny: extra.deny ?? ["Bash(git merge *)"],
    ask: [],
    allow: extra.allow ?? ["Bash(ls)"],
  },
  hooks: { PreToolUse: extra.hooks ?? [guardHook("bun /p/alphonse-guard.ts")] },
  statusLine: { type: "command", command: "bun /p/alphonse-status.ts --claude" },
});

const install = (root: string, fragment: object): Result =>
  inRoot(
    root,
    `import { installClaudeSettings } from ${src("tick/install/claude-settings.ts")};
     installClaudeSettings(JSON.parse(process.env.FRAGMENT));`,
    { FRAGMENT: JSON.stringify(fragment) },
  );

test("a fresh project gets the settings file and a record of the rules we added", () => {
  const root = newRoot();
  const run = install(root, ours());
  expect(run.code).toBe(0);
  expect(run.out).toContain(`installed ${SETTINGS}\n`);
  const settings = read(root, SETTINGS);
  expect(settings.permissions.deny).toEqual(["Bash(git merge *)"]);
  expect(settings.permissions.allow).toEqual(["Bash(ls)"]);
  expect(settings.hooks.PreToolUse).toHaveLength(1);
  expect(settings.statusLine.command).toContain("alphonse-status.ts");
  expect(read(root, MANAGED).allow).toEqual(["Bash(ls)"]);
  expect(existsSync(join(root, `${SETTINGS}.alphonse-backup`))).toBe(false);
});

test("a second identical run changes nothing and prints nothing", () => {
  const root = newRoot();
  install(root, ours());
  const before = readFileSync(join(root, SETTINGS), "utf8");
  const run = install(root, ours());
  expect(run.code).toBe(0);
  expect(run.out).toBe("");
  expect(readFileSync(join(root, SETTINGS), "utf8")).toBe(before);
});

test("an existing settings file is merged, not replaced, and backed up once", () => {
  const root = newRoot();
  const mine = JSON.stringify({
    model: "opus",
    permissions: { allow: ["Bash(make)"], deny: ["Bash(rm *)"] },
    hooks: { PreToolUse: [guardHook("my-own-check")], Stop: [{ hooks: [] }] },
    statusLine: { type: "command", command: "my-status" },
  });
  write(root, SETTINGS, mine);
  const run = install(root, ours());
  expect(run.out).toContain("(merged into the existing file)");
  const settings = read(root, SETTINGS);
  expect(settings.model).toBe("opus");
  expect(settings.permissions.allow).toEqual(["Bash(make)", "Bash(ls)"]);
  expect(settings.permissions.deny).toEqual(["Bash(rm *)", "Bash(git merge *)"]);
  expect(
    settings.hooks.PreToolUse.map(
      (hook: { hooks: { command: string }[] }) => hook.hooks[0]?.command,
    ),
  ).toEqual(["my-own-check", "bun /p/alphonse-guard.ts"]);
  expect(settings.hooks.Stop).toEqual([{ hooks: [] }]);
  expect(settings.statusLine.command).toBe("my-status");
  expect(readFileSync(join(root, `${SETTINGS}.alphonse-backup`), "utf8")).toBe(mine);
  install(root, ours({ allow: ["Bash(ls)", "Bash(pwd)"] }));
  expect(readFileSync(join(root, `${SETTINGS}.alphonse-backup`), "utf8")).toBe(mine);
});

test("our own hook is replaced on a later run, not added twice", () => {
  const root = newRoot();
  install(root, ours());
  install(root, ours({ hooks: [guardHook("bun /q/alphonse-guard.ts")] }));
  const commands = read(root, SETTINGS).hooks.PreToolUse.map(
    (hook: { hooks: { command: string }[] }) => hook.hooks[0]?.command,
  );
  expect(commands).toEqual(["bun /q/alphonse-guard.ts"]);
});

test("a hook that carries the setup mark counts as ours", () => {
  const root = newRoot();
  const setup = { hooks: [{ type: "command", command: `${SETUP_HOOK_MARK}/old/tick.ts setup` }] };
  write(root, SETTINGS, JSON.stringify({ hooks: { SessionStart: [setup] } }));
  install(root, { ...ours(), hooks: { SessionStart: [] } });
  expect(read(root, SETTINGS).hooks.SessionStart).toEqual([]);
});

test("a rule we added earlier and no longer ship is removed, while the user's own rule stays", () => {
  const root = newRoot();
  write(root, SETTINGS, JSON.stringify({ permissions: { allow: ["Bash(ls)"] } }));
  install(root, ours({ allow: ["Bash(ls)", "Bash(pwd)"] })); // user already had `ls`; we added `pwd`
  expect(read(root, SETTINGS).permissions.allow).toEqual(["Bash(ls)", "Bash(pwd)"]);
  expect(read(root, MANAGED).allow).toEqual(["Bash(pwd)"]);
  install(root, ours({ allow: [] }));
  expect(read(root, SETTINGS).permissions.allow).toEqual(["Bash(ls)"]);
});

test("a settings file that is not valid JSON is refused and left alone", () => {
  const root = newRoot();
  write(root, SETTINGS, "{ nope");
  const run = install(root, ours());
  expect(run.code).not.toBe(0);
  expect(run.err).toContain("is not valid JSON");
  expect(readFileSync(join(root, SETTINGS), "utf8")).toBe("{ nope");
});

test("a settings file that is not a JSON object is refused", () => {
  const root = newRoot();
  write(root, SETTINGS, "[]");
  const run = install(root, ours());
  expect(run.code).not.toBe(0);
  expect(run.err).toContain("must hold a JSON object");
});

test("our hook left in the shared .claude/settings.json moves to the local file, theirs stays", () => {
  const root = newRoot();
  write(
    root,
    ".claude/settings.json",
    JSON.stringify({
      hooks: { PreToolUse: [guardHook("my-own-check"), guardHook("bun /old/alphonse-guard.ts")] },
    }),
  );
  const run = install(root, ours());
  expect(run.out).toContain("moved the alphonse's rules out of .claude/settings.json");
  const shared = read(root, ".claude/settings.json");
  expect(shared.hooks.PreToolUse).toHaveLength(1);
  expect(shared.hooks.PreToolUse[0].hooks[0].command).toBe("my-own-check");
});

test("a shared settings file with none of our hooks is not touched", () => {
  const root = newRoot();
  const text = '{"model":"opus"}';
  write(root, ".claude/settings.json", text);
  install(root, ours());
  expect(readFileSync(join(root, ".claude/settings.json"), "utf8")).toBe(text);
});
