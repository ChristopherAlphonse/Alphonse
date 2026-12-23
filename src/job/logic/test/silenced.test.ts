import { expect, test } from "bun:test";
import { readChangedText } from "../diff-text.ts";
import { findSilenced } from "../silenced.ts";

const isTest = (path: string): boolean => path.includes(".test.");
const adding = (path: string, ...added: string[]) => ({ path, added, removed: [] });
const labels = (path: string, text: string): string[] =>
  findSilenced([adding(path, text)], isTest).map(({ label }) => label);

test("a new suppression comment or annotation is caught in every stack", () => {
  for (const text of [
    "// @ts-ignore",
    "/* @ts-expect-error */",
    "call(); // eslint-disable-line no-eval",
    "// oxlint-disable-next-line no-eval -- a reason",
    "// biome-ignore lint: x",
    "/* istanbul ignore next */",
    "// Stryker disable all",
    "x = f()  # noqa: E501",
    "x = f()  # type: ignore[arg-type]",
    "if x:  # pragma: no cover",
    "# rubocop:disable Metrics",
    "# pylint: disable=broad-except",
    "f() //nolint:errcheck",
    "query(sql) // nosemgrep",
    '@SuppressWarnings("unchecked")',
    '@Suppress("UNCHECKED_CAST")',
    "#[allow(dead_code)]",
    "#pragma warning disable CS0168",
  ]) {
    expect(`${text} -> ${labels("a.src", text).join()}`).toBe(`${text} -> silenced check`);
  }
});

test("an error handler with nothing in it is caught, also when it spans lines", () => {
  for (const text of [
    "try { run(); } catch {}",
    "} catch (error) {\n  }",
    "load().catch(() => {});",
    "except ValueError:\n        pass",
  ]) {
    expect(labels("a.src", text)).toEqual(["error swallowed by an empty handler"]);
  }
  expect(labels("a.ts", "} catch {\n  // the file is optional\n}")).toEqual([]);
  expect(labels("a.ts", "} catch (error) { report(error); }")).toEqual([]);
});

test("a stub that only says it is not implemented is caught", () => {
  for (const text of [
    'throw new Error("Not implemented");',
    "throw new Error('refunds are not yet implemented');",
    "throw new NotImplementedException();",
    "raise NotImplementedError",
    "todo!()",
    'panic("not implemented")',
  ]) {
    expect(labels("a.src", text)).toEqual(["unfinished stub"]);
  }
});

test("ordinary code that mentions these words is not flagged", () => {
  for (const text of [
    'const rule = "eslint-disable";',
    "const todo = todos.find((each) => each.done);",
    'throw new Error("refund was not found");',
    "// ignore blank lines",
    "const allow = [1];",
  ]) {
    expect(`${text} -> ${labels("a.ts", text).join()}`).toBe(`${text} -> `);
  }
});

test("tests may stub and swallow errors, but not silence a check", () => {
  expect(labels("a.test.ts", "run().catch(() => {});")).toEqual([]);
  expect(labels("a.test.ts", 'throw new Error("not implemented");')).toEqual([]);
  expect(labels("a.test.ts", "// @ts-ignore")).toEqual(["silenced check"]);
});

test("moving a line that was already silenced is not a finding, but a second copy is", () => {
  const old = { path: "old.ts", added: [], removed: ["  // @ts-ignore"] };
  expect(findSilenced([old, adding("new.ts", "// @ts-ignore")], isTest)).toEqual([]);
  expect(findSilenced([old, adding("new.ts", "// @ts-ignore\n// @ts-ignore")], isTest)).toEqual([
    { label: "silenced check", path: "new.ts", text: "// @ts-ignore" },
  ]);
});

test("a patch is read hunk by hunk, and lines that look like file headers stay content", () => {
  const patch = [
    "diff --git a/src/a.ts b/src/a.ts",
    "--- a/src/a.ts",
    "+++ b/src/a.ts",
    "@@ -1 +1,2 @@",
    "--- old comment",
    "+++count;",
    "+two",
    "@@ -9,0 +11 @@",
    "+three",
    "diff --git a/b.ts b/b.ts",
    "--- a/b.ts",
    "+++ b/b.ts",
    "@@ -1 +0,0 @@",
    "-gone",
  ].join("\n");
  expect(readChangedText(patch)).toEqual([
    { path: "src/a.ts", added: ["++count;\ntwo", "three"], removed: ["-- old comment"] },
    { path: "b.ts", added: [], removed: ["gone"] },
  ]);
});
