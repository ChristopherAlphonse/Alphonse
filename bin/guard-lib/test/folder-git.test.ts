import { expect, test } from "bun:test";
import { FOLDER_READS, isFolderGit, plainFolderRead } from "../folder-git.ts";

test("a read in another folder becomes the same command in this one", () => {
  for (const read of FOLDER_READS) {
    expect(plainFolderRead(`git -C ../wt ${read}`)).toBe(`git ${read}`);
  }
  expect(plainFolderRead('git -C "my dir/wt" diff --stat main')).toBe("git diff --stat main");
  expect(plainFolderRead("git -C 'my dir/wt' log -3")).toBe("git log -3");
});

test("anything but a plain read is not one", () => {
  const others = [
    "git -C wt push status",
    "git -C wt statusx",
    "git -C wt -c core.fsmonitor=x status",
    "git -C wt -C other status",
    "git -C wt --git-dir=x status",
    "git -C wt branch -D main",
    "git -C wt branch --show-current -D main",
    "git -C $HOME status",
    'git -C "$HOME" status',
    "git -C wt",
    "git status",
  ];
  expect(others.filter((command) => plainFolderRead(command) !== null)).toEqual([]);
});

test("folder git is git with -C first", () => {
  expect(isFolderGit("/usr/bin/git -C wt status")).toBe(true);
  expect(isFolderGit("git status -C")).toBe(false);
  expect(isFolderGit("make -C wt")).toBe(false);
});
