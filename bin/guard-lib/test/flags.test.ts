import { expect, test } from "bun:test";
import { checkFlags } from "../flags.ts";
import { blockReason } from "./blocks.ts";

const blocked = (segment: string) => blockReason(() => checkFlags(segment)) !== null;

test("an empty segment passes", () => {
  expect(blocked("")).toBe(false);
});

test("a command with no flag spec passes with any flags", () => {
  expect(blocked("ls -la --color=auto")).toBe(false);
  expect(blocked("constructor -x")).toBe(false);
});

test("find: word flags that delete or run programs block, others pass", () => {
  for (const flag of ["-delete", "-exec", "-execdir", "-ok", "-fprint"]) {
    expect(blocked(`find . ${flag} x`)).toBe(true);
  }
  expect(blocked("find . -name '*.ts' -type f")).toBe(false);
});

test("a short flag is found inside a bundle, a long flag by name or name=value", () => {
  expect(blocked("sort -ro out")).toBe(true);
  expect(blocked("sort --output=out x")).toBe(true);
  expect(blocked("sort --output out x")).toBe(true);
  expect(blocked("sort -nr x")).toBe(false);
  expect(blocked("sort --reverse x")).toBe(false);
});

test("a short flag letter in a long flag does not count", () => {
  expect(blocked("fd --hidden x")).toBe(false);
  expect(blocked("fd -x rm")).toBe(true);
  expect(blocked("fd --exec rm")).toBe(true);
});

test("the command is read by its basename", () => {
  expect(blocked("/usr/bin/find . -delete")).toBe(true);
});

test("git rules are keyed on `git <subcommand>`", () => {
  expect(blocked("git branch -D topic")).toBe(true);
  expect(blocked("git branch -vv")).toBe(false);
  expect(blocked("git branch --set-upstream-to=origin/x")).toBe(true);
  expect(blocked("git tag -d v1")).toBe(true);
  expect(blocked("git log --output=x")).toBe(true);
  expect(blocked("git log --oneline")).toBe(false);
  expect(blocked("git status -f")).toBe(false);
});

test("a quoted flag value is read as one word", () => {
  expect(blocked(`rg --pre "cat" x`)).toBe(true);
  expect(blocked(`rg "--pre" x`)).toBe(true);
});

test("the block message names the segment and the flag", () => {
  const reason = blockReason(() => checkFlags("date -s now"));
  expect(reason).toContain("`date -s now` uses -s");
});

test("sed may only print a range", () => {
  expect(blocked("sed -n 1,20p file")).toBe(false);
  expect(blocked("sed -n $,5p file")).toBe(false);
  expect(blocked("sed -n 5p file")).toBe(true);
  expect(blocked("sed s/a/b/ file")).toBe(true);
  expect(blocked("sed")).toBe(true);
});

test("sed with -i, -e, -f or -s blocks even with a range script", () => {
  expect(blocked("sed -i 1,2p file")).toBe(true);
  expect(blocked("sed -ne 1,2p file")).toBe(true);
  expect(blocked("sed --in-place 1,2p file")).toBe(true);
});

test("uniq takes at most one positional argument", () => {
  expect(blocked("uniq in")).toBe(false);
  expect(blocked("uniq -c in")).toBe(false);
  expect(blocked("uniq in out")).toBe(true);
});
