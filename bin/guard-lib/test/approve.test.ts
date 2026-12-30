import { expect, test } from "bun:test";
import { folderReadApproval } from "../approve.ts";
import { splitCommands } from "../shell.ts";

const isApproved = (command: string) =>
  folderReadApproval(command, splitCommands(command)) !== null;

test("a git read in another folder is approved, alone or next to other allowed commands", () => {
  const reads = [
    "git -C wt status",
    'git -C "my dir/wt" diff --stat main',
    "git -C wt log --format='%h <%an> $x #1' -3 | rg 'foo$'",
    "git -C wt log -3 2>&1 | head -5",
    "git -C wt show HEAD:a.ts 2>/dev/null && rg x a.ts",
    "git -C wt status\ngit -C wt diff",
  ];
  expect(reads.filter((command) => !isApproved(command))).toEqual([]);
});

test("Claude Code's own rules decide when the command does more than read", () => {
  const others = [
    "git status",
    "rg 'git -C wt status' a.ts",
    "git -C wt log > ~/.zshrc",
    "git -C wt log >/dev/null/../../x",
    "git -C wt log >> notes.md",
    "git -C wt diff --no-index a - < b",
    'git -C wt show "$REF"',
    "git -C wt show $(cat ref)",
    "git -C wt show `cat ref`",
    "cd wt && git -C . status",
    "git -C wt status && mkdir -p /tmp/x",
    "git -C wt status # it's fine > x",
  ];
  expect(others.filter(isApproved)).toEqual([]);
});
