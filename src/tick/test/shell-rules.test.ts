import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { STAGE_RULES } from "../../job/pipeline/pipeline.ts";
import { BIN, HARNESSES, type Harness } from "../core/env.ts";
import { shellPolicy } from "../core/policy.ts";

const SHELL_KEYWORDS = new Set(["&&", "||", ";", "|", "if"]);
const dir = realpathSync(mkdtempSync(join(tmpdir(), "shell-rules-")));
mkdirSync(join(dir, "src"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const rulesFile = (harness: Harness) => join(dir, `${harness}.json`);
for (const harness of HARNESSES) {
  writeFileSync(
    rulesFile(harness),
    JSON.stringify({ ...shellPolicy(harness), no_write: [], write_only: [] }),
  );
}

async function verdict(harness: Harness, command: string): Promise<"allowed" | "refused"> {
  const event = JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: dir });
  const guard = Bun.spawn([process.execPath, join(BIN, "guard.ts"), rulesFile(harness)], {
    stdin: Buffer.from(event),
    stderr: "ignore",
  });
  return (await guard.exited) === 0 ? "allowed" : "refused";
}

function commandsIn(start: string): string[] {
  const line = STAGE_RULES.split("\n").find((text) => text.startsWith(start)) ?? "";
  return [...line.matchAll(/`([^`]+)`/g)]
    .map(([, command = ""]) =>
      command.replaceAll("<dir>", "src").replaceAll("<file>", "a.ts").replace("<command>", "ls"),
    )
    .filter((command) => !SHELL_KEYWORDS.has(command));
}

async function wronglyTreated(
  commands: string[],
  wanted: "allowed" | "refused",
): Promise<string[]> {
  const checked = await Promise.all(
    HARNESSES.flatMap((harness) =>
      commands.map(async (command) => ({
        name: `${harness}: ${command}`,
        isRight: (await verdict(harness, command)) === wanted,
      })),
    ),
  );
  return checked.filter(({ isRight }) => !isRight).map(({ name }) => name);
}

test("every command the stage rules say runs passes the guard on every CLI", async () => {
  const commands = commandsIn("- Runs:");
  expect(commands).toContain("git merge-base");
  expect(commands).toContain("git -C src status");
  expect(await wronglyTreated(commands, "allowed")).toEqual([]);
  expect(await wronglyTreated(["cd src && ls", "git merge-base main HEAD"], "allowed")).toEqual([]);
});

test("every command the stage rules say is refused is refused on every CLI", async () => {
  const commands = commandsIn("- Refused");
  expect(commands).toContain("git -C src add a.ts");
  expect(await wronglyTreated(commands, "refused")).toEqual([]);
  expect(
    await wronglyTreated(["git merge x", "git mergetool", "git worktree add x"], "refused"),
  ).toEqual([]);
});

test("git -C reads another folder and does nothing else, on every CLI", async () => {
  const reads = [
    "git -C src status --short",
    "git -C src diff main -- config.ts",
    "git -C src merge-base main HEAD",
    "git -C src branch --show-current && git -C src log --oneline -3",
    "git -C src log -3 && rg x a.ts",
  ];
  const others = [
    "git -C src push origin feature",
    "git -C src push status",
    "git -C src commit -m status",
    "git -C src config user.name x",
    "git -C src checkout main",
    "git -C src rm a.ts",
    "git -C src -c core.fsmonitor=x status",
    "git -C src diff --output=a.ts",
    "git -C src status && git -C src stash",
  ];
  expect(await wronglyTreated(reads, "allowed")).toEqual([]);
  expect(await wronglyTreated(others, "refused")).toEqual([]);
});
