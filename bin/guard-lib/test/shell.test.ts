import { expect, test } from "bun:test";
import { canTrackQuotes, maskQuotedRedirects, splitCommands, words } from "../shell.ts";
import { blockReason } from "./blocks.ts";

test("splitCommands: splits on every operator and trims", () => {
  expect(splitCommands("a && b || c; d | e & f\ng")).toEqual(["a", "b", "c", "d", "e", "f", "g"]);
});

test("splitCommands: drops empty segments", () => {
  expect(splitCommands(" ; ;; ")).toEqual([]);
  expect(splitCommands("")).toEqual([]);
});

test("splitCommands: operators inside quotes stay in one segment", () => {
  expect(splitCommands(`echo "a && b" 'c ; d'`)).toEqual([`echo "a && b" 'c ; d'`]);
});

test("splitCommands: an escaped operator does not split", () => {
  expect(splitCommands("echo a\\;b")).toEqual(["echo a\\;b"]);
});

test("splitCommands: $( and backticks split, even inside double quotes", () => {
  expect(splitCommands("echo $(rm x)")).toEqual(["echo", "rm x"]);
  expect(splitCommands("echo `rm x`")).toEqual(["echo", "rm x"]);
  expect(splitCommands(`echo "$(rm x)"`)).toContain(`rm x)"`);
  expect(splitCommands("echo $(rm x) y")).toEqual(["echo", "rm x", "y"]);
});

test("splitCommands: single quotes hide $( and backticks", () => {
  expect(splitCommands("echo '$(rm x)'")).toEqual(["echo '$(rm x)'"]);
});

test("splitCommands: parentheses and braces split", () => {
  expect(splitCommands("(a) {b}")).toEqual(["a", "b"]);
});

test("splitCommands: an unclosed quote blocks", () => {
  expect(blockReason(() => splitCommands("echo 'oops"))).toContain("a quote that never closes");
  expect(blockReason(() => splitCommands('echo "oops'))).toContain("never closes");
});

test("splitCommands: a closed quote does not block", () => {
  expect(blockReason(() => splitCommands(`echo "ok" 'ok'`))).toBeNull();
});

test("words: splits on whitespace and removes quotes", () => {
  expect(words(`git  commit -m "a b" 'c d'`)).toEqual(["git", "commit", "-m", "a b", "c d"]);
});

test("words: adjacent quoted parts join into one word", () => {
  expect(words(`a"b c"'d'e`)).toEqual(["ab cde"]);
});

test("words: an empty quoted string is an empty word", () => {
  expect(words(`a "" b`)).toEqual(["a", "", "b"]);
});

test("words: a backslash escapes the next character", () => {
  expect(words("a\\ b c")).toEqual(["a b", "c"]);
});

test('words: inside double quotes only \\" and \\\\ are unescaped', () => {
  expect(words(String.raw`"a\"b" "c\\d" "e\nf"`)).toEqual([`a"b`, "c\\d", "e\\nf"]);
});

test("words: single quotes keep backslashes", () => {
  expect(words(String.raw`'a\b'`)).toEqual([String.raw`a\b`]);
});

test("words: an unclosed quote or trailing backslash falls back to plain whitespace words", () => {
  expect(words(`git push --force "oops`)).toEqual(["git", "push", "--force", '"oops']);
  expect(words("ls a\\")).toEqual(["ls", "a\\"]);
});

test("words: empty input gives no words", () => {
  expect(words("   ")).toEqual([]);
});

test("maskQuotedRedirects: hides > inside quotes and keeps a real redirect", () => {
  expect(maskQuotedRedirects(`rg "a > b" 'c > d'`)).toBe(`rg "a _ b" 'c _ d'`);
  expect(maskQuotedRedirects(`echo "it's" > x 'b'`)).toBe(`echo "it's" > x 'b'`);
});

test("canTrackQuotes: false wherever a stray quote could hide a redirect", () => {
  expect(canTrackQuotes(`rg "a > b" src`)).toBe(true);
  for (const command of [
    "echo a # don't\necho x > .env # '",
    `echo "$(echo "a" > .env)"`,
    "echo `x`",
    "cat <<EOF",
    String.raw`echo \" > .env \"`,
  ]) {
    expect(canTrackQuotes(command)).toBe(false);
  }
});
