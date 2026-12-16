import { expect, test } from "bun:test";
// @ts-expect-error plain JS module shared with the extension
import { checkScript } from "../../extension/policy.js";
import { LABEL_FUNCTION, describeScript } from "../../extension/describe.js";
import {
  TEXT_KINDS,
  commitChange,
  cssFor,
  elementOrThrow,
  fieldKind,
  fieldPairs,
  isChecked,
  overlay,
  pointFor,
  snapshot,
  wantsChecked,
} from "../client/page.ts";

test("an @N ref becomes an attribute selector, anything else passes through", () => {
  expect(cssFor("@3")).toBe('[data-browse-ref="3"]');
  expect(cssFor("#save")).toBe("#save");
});

test("a selector with quotes and backslashes still builds a valid script", () => {
  const script = `return ${elementOrThrow('a[title="x\\"]\\')}`;
  expect(() =>
    new Bun.Transpiler({ loader: "js" }).transformSync(`function f(){${script}}`),
  ).not.toThrow();
});

test("fill pairs targets with values, keeping selectors that contain = or spaces whole", () => {
  expect(fieldPairs(["@3", "alice", 'input[name="a b"]', "x=y"])).toEqual([
    ["@3", "alice"],
    ['input[name="a b"]', "x=y"],
  ]);
  expect(() => fieldPairs([])).toThrow("pairs of SEL|@N and VALUE");
  expect(() => fieldPairs(["@3"])).toThrow("pairs of SEL|@N and VALUE");
});

test("checkbox values read as on or off", () => {
  for (const on of ["on", "TRUE", "yes", "1", "checked"]) {
    expect(wantsChecked(on)).toBe(true);
  }
  for (const off of ["off", "false", "no", "0", "", "maybe"]) {
    expect(wantsChecked(off)).toBe(false);
  }
});

test("fill's page scripts pass the script guard and transpile", () => {
  for (const code of [fieldKind("@3"), isChecked("#agree"), commitChange('input[name="q"]')]) {
    expect(() => checkScript(code)).not.toThrow();
    expect(() =>
      new Bun.Transpiler({ loader: "js" }).transformSync(`function f(){return ${code}}`),
    ).not.toThrow();
  }
  expect(TEXT_KINDS.has("password")).toBe(true);
  expect(TEXT_KINDS.has("file")).toBe(false);
});

test("the overlay script avoids innerHTML so Trusted Types pages accept it, and still transpiles", () => {
  const script = overlay("a", "b");
  expect(script).not.toContain("innerHTML");
  expect(() =>
    new Bun.Transpiler({ loader: "js" }).transformSync(`function f(){${script}}`),
  ).not.toThrow();
});

test("the click point, snapshot and element label scripts pass the script guard and transpile", () => {
  for (const code of [
    pointFor("@3"),
    pointFor('a[title="x"]'),
    snapshot(""),
    describeScript("#a"),
  ]) {
    expect(() => checkScript(code)).not.toThrow();
    expect(() =>
      new Bun.Transpiler({ loader: "js" }).transformSync(`function f(){return ${code}}`),
    ).not.toThrow();
  }
});

test("labels never read what a person typed, except on buttons", () => {
  expect(LABEL_FUNCTION).toContain('const holdsTyping = tag === "input" || tag === "textarea"');
  expect(LABEL_FUNCTION).toContain('(buttonLike ? e.value : "")');
  expect(snapshot("")).not.toMatch(/\|\| e\.value \|\|/);
});

test("scrolling is instant, so the cursor and the click see the same position", () => {
  expect(pointFor("#a")).toContain('behavior: "instant"');
  expect(overlay("a", "b", "#a")).toContain('behavior: "instant"');
  expect(overlay("a", "b", "#a")).not.toMatch(/scrollIntoView\(\{ block: "center" \}\)/);
});
