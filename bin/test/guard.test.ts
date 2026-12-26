import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const guard = join(import.meta.dir, "..", "guard.ts");
const dir = realpathSync(mkdtempSync(join(tmpdir(), "bin-guard-")));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const rulesFile = join(dir, "rules.json");
writeFileSync(
  rulesFile,
  JSON.stringify({
    deny: ["rm -rf *", "curl *"],
    ask: ["git reset*"],
    allow: ["ls*", "echo*", "cat*", "git status*"],
    no_write: ["**/.env"],
    write_only: [],
  }),
);

const run = (event: unknown, cwd = dir) =>
  Bun.spawnSync(["bun", guard, rulesFile], {
    cwd,
    stdin: new TextEncoder().encode(JSON.stringify(event)),
  });
const bash = (command: string, tool = "Bash") =>
  run({ tool_name: tool, tool_input: { command }, cwd: dir });

test("every shell tool name is checked, and a block says why on stderr", () => {
  for (const tool of ["Bash", "bash", "execute_bash", "shell", "Monitor"]) {
    expect(bash("ls", tool).exitCode).toBe(0);
    const blocked = bash("whoami", tool);
    expect(blocked.exitCode).toBe(2);
    expect(blocked.stderr.toString()).toContain("`whoami` is not on the allow list");
  }
});

test("a PowerShell call is blocked even when bash would allow the same text", () => {
  for (const tool of ["PowerShell", "execute_pwsh"]) {
    const blocked = bash("ls", tool);
    expect(blocked.exitCode).toBe(2);
    expect(blocked.stderr.toString()).toContain("PowerShell");
  }
});

const HUNG_GIT_TEST_TIMEOUT_MS = 15_000;
const EXECUTABLE = 0o755;

test(
  "a git that hangs blocks the push instead of hanging or passing the guard",
  () => {
    const fakeBin = join(dir, "hung-git");
    mkdirSync(fakeBin);
    writeFileSync(join(fakeBin, "git"), "#!/bin/sh\nexec sleep 30\n", { mode: EXECUTABLE });
    const pushRules = join(dir, "push-rules.json");
    writeFileSync(
      pushRules,
      JSON.stringify({ deny: [], ask: [], allow: ["git push*"], no_write: [], write_only: [] }),
    );
    const event = { tool_name: "Bash", tool_input: { command: "git push origin x" }, cwd: dir };
    const blocked = Bun.spawnSync([process.execPath, guard, pushRules], {
      cwd: dir,
      env: { ...process.env, PATH: `${fakeBin}:${process.env["PATH"] ?? ""}` },
      stdin: new TextEncoder().encode(JSON.stringify(event)),
    });
    expect(blocked.exitCode).toBe(2);
    expect(blocked.stderr.toString()).toContain("git did not answer");
  },
  HUNG_GIT_TEST_TIMEOUT_MS,
);

test("every write tool name is checked against no_write", () => {
  const tools = [
    "fs_write",
    "fs_append",
    "str_replace",
    "delete_file",
    "Write",
    "Edit",
    "MultiEdit",
    "NotebookEdit",
    "write",
    "edit",
    "multiedit",
  ];
  for (const tool of tools) {
    const input = (path: string) => ({
      tool_name: tool,
      tool_input: { path, file_path: path },
      cwd: dir,
    });
    expect(run(input(join(dir, ".env"))).exitCode).toBe(2);
    expect(run(input(join(dir, "ok.txt"))).exitCode).toBe(0);
  }
});

test("a blank or operator-only command blocks", () => {
  expect(bash("").exitCode).toBe(2);
  expect(bash("   ").exitCode).toBe(2);
  expect(bash(" ; ").exitCode).toBe(2);
});

test("the deny rule sees the whole command, not only its segments", () => {
  expect(bash("ls && rm -rf x").exitCode).toBe(2);
  expect(bash("rm -rf x").stderr.toString()).toContain("is denied");
});

test("an ask rule says a human is needed", () => {
  const result = bash("git reset --hard");
  expect(result.exitCode).toBe(2);
  expect(result.stderr.toString()).toContain("needs a human");
});

test("a command substitution or backtick is its own segment and must be allowed", () => {
  expect(bash("echo $(ls)").exitCode).toBe(0);
  expect(bash("echo $(whoami)").exitCode).toBe(2);
  expect(bash("echo `whoami`").exitCode).toBe(2);
  expect(bash(`echo "$(whoami)"`).exitCode).toBe(2);
});

test("a deny rule is matched against a substituted command too", () => {
  expect(bash("echo $(curl x)").exitCode).toBe(2);
});

test("a file-descriptor duplication is not a redirect or a second command", () => {
  expect(bash("ls 2>&1").exitCode).toBe(0);
  expect(bash("ls >&2").exitCode).toBe(0);
});

test("both > and >> are write checks, with or without quotes or a space", () => {
  expect(bash("echo x > .env").exitCode).toBe(2);
  expect(bash("echo x >> .env").exitCode).toBe(2);
  expect(bash("echo x >.env").exitCode).toBe(2);
  expect(bash(`echo x > ".env"`).exitCode).toBe(2);
  expect(bash(`echo x >> '.env'`).exitCode).toBe(2);
  expect(bash("echo x > ok.txt").exitCode).toBe(0);
  expect(bash("echo x 2> /dev/null").exitCode).toBe(0);
});

test("a redirect target with a variable is blocked because the guard cannot resolve it", () => {
  const result = bash("echo x > $TARGET");
  expect(result.exitCode).toBe(2);
  expect(result.stderr.toString()).toContain("cannot resolve");
  expect(bash(`echo x > "$HOME/a"`).exitCode).toBe(2);
});

test("a relative redirect is resolved against the event cwd", () => {
  expect(bash("echo x > sub/../.env").exitCode).toBe(2);
});

test("the event cwd is optional and may be null", () => {
  expect(run({ tool_name: "Bash", tool_input: { command: "ls" } }).exitCode).toBe(0);
  expect(run({ tool_name: "Bash", tool_input: { command: "ls" }, cwd: null }).exitCode).toBe(0);
});

test("an event that is not an object, or whose input is not an object, fails closed", () => {
  for (const event of [[], "x", 5, null, { tool_name: "Bash", tool_input: "ls" }]) {
    expect(run(event).exitCode).toBe(2);
  }
  expect(run({ tool_name: 5, tool_input: {} }).exitCode).toBe(2);
});

test("a tool that is neither shell nor write passes with any input", () => {
  expect(run({ tool_name: "Read", tool_input: { path: "/etc/passwd" }, cwd: dir }).exitCode).toBe(
    0,
  );
});

test("cd into a worktree before a commit checks the worktree's branch", () => {
  const sh = (cwd: string, command: string) =>
    expect(Bun.spawnSync(["sh", "-c", command], { cwd }).exitCode).toBe(0);
  const root = join(dir, "root");
  sh(dir, "git init -q -b main root");
  sh(root, "git -c user.email=a@b -c user.name=a commit -q --allow-empty -m x");
  sh(root, "git worktree add -q -b feature/x wt");
  writeFileSync(
    rulesFile.replace("rules", "git-rules"),
    JSON.stringify({
      deny: [],
      ask: [],
      allow: ["cd*", "git commit*"],
      no_write: [],
      write_only: [],
    }),
  );
  const check = (command: string) =>
    Bun.spawnSync(["bun", guard, rulesFile.replace("rules", "git-rules")], {
      cwd: root,
      stdin: new TextEncoder().encode(
        JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: root }),
      ),
    });
  expect(check("cd wt && git commit -m x").exitCode).toBe(0);
  const onMain = check("git commit -m x");
  expect(onMain.exitCode).toBe(2);
  expect(onMain.stderr.toString()).toContain("commits to main");
});

test("git rm deletes named files only", () => {
  const rmRules = rulesFile.replace("rules", "rm-rules");
  writeFileSync(
    rmRules,
    JSON.stringify({
      deny: ["git -C * rm*"],
      ask: [],
      allow: ["git rm *"],
      no_write: [],
      write_only: [],
    }),
  );
  const check = (command: string) =>
    Bun.spawnSync(["bun", guard, rmRules], {
      cwd: dir,
      stdin: new TextEncoder().encode(
        JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: dir }),
      ),
    }).exitCode;
  expect(check("git rm src/A.cs")).toBe(0);
  expect(check("git rm --cached src/A.cs")).toBe(0);
  expect(check("git rm src/my-file.cs")).toBe(0);
  const refused = [
    "git rm -r src",
    "git rm -rf src",
    "git rm -f src/A.cs",
    "git rm --force src/A.cs",
    "git rm .",
    "git rm '*.cs'",
    "git rm src/*.cs",
    "git rm ':/'",
    "git -C wt rm src/A.cs",
    "git --no-pager rm src/A.cs",
  ];
  for (const command of refused) {
    expect(check(command)).toBe(2);
  }
});

const folderRules = join(dir, "folder-rules.json");
mkdirSync(join(dir, "wt"));
mkdirSync(join(dir, "locked"));
writeFileSync(
  folderRules,
  JSON.stringify({
    deny: ["curl *"],
    ask: [],
    allow: ["cd *", "echo *", "rg *", "mkdir *", "ls *"],
    no_write: ["**/locked/**"],
    write_only: [`${dir}/wt/**`],
  }),
);
const inFolders = (command: string) => {
  const result = Bun.spawnSync(["bun", guard, folderRules], {
    cwd: dir,
    stdin: new TextEncoder().encode(
      JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: dir }),
    ),
  });
  return { isAllowed: result.exitCode === 0, reason: result.stderr.toString() };
};

test("a redirect after a leading cd is checked in that folder", () => {
  expect(inFolders("cd wt && echo x > out.txt").isAllowed).toBe(true);
  expect(inFolders("cd locked && echo x > a").reason).toContain("/locked/a");
  expect(inFolders("echo x > out.txt").isAllowed).toBe(false);
});

test("a cd that may not move the shell never widens where a redirect may write", () => {
  for (const command of [
    "(cd wt); echo x > out.txt",
    "cd wt | echo x > out.txt",
    "cd wt; echo x > out.txt",
    "cd missing && echo x; echo x > out.txt",
    "cd wt && cd .. && echo x > out.txt",
  ]) {
    expect(inFolders(command).isAllowed, command).toBe(false);
  }
});

test("a > inside quotes is text, unless the quotes cannot be trusted", () => {
  expect(inFolders(`rg "a > b" wt`).isAllowed).toBe(true);
  expect(inFolders(`echo "a" > ".env"`).isAllowed).toBe(false);
  expect(inFolders(`echo "$(echo "a" > .env)"`).isAllowed).toBe(false);
  expect(inFolders("echo a # don't\necho x > .env # '").isAllowed).toBe(false);
});

test("mkdir is held to the same folders as a write", () => {
  expect(inFolders("mkdir -p wt/src/new").isAllowed).toBe(true);
  expect(inFolders("mkdir -p src").isAllowed).toBe(false);
  expect(inFolders("mkdir wt/$NAME").reason).toContain("cannot resolve");
});

test("one refusal names every refused part, with its alternative", () => {
  const { reason } = inFolders("cp a b && ls && curl x | awk y");
  expect(reason).toContain("`cp a b` is not on the allow list (use your file edit or write tool)");
  expect(reason).toContain("`curl x` is denied");
  expect(reason).toContain("`awk y` is not on the allow list");
  expect(reason).not.toContain("`ls`");
});
