import { expect, test } from "bun:test";
// @ts-expect-error plain JS module shared with the extension
import { checkScript } from "../../extension/policy.js";
import {
  TEXT_KINDS,
  commitChange,
  cssFor,
  elementOrThrow,
  fieldKind,
  fieldPairs,
  handoffCard,
  isChecked,
  overlay,
  removeHandoffCard,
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

test("the handoff card shows any message as text, passes the script guard and transpiles", () => {
  const script = handoffCard("Claude Code", 'Log in "here" </div><img src=x onerror=alert(1)>');
  expect(script).not.toContain("innerHTML");
  expect(script).toContain("textContent");
  for (const code of [script, removeHandoffCard()]) {
    expect(() => checkScript(code)).not.toThrow();
    expect(() =>
      new Bun.Transpiler({ loader: "js" }).transformSync(`function f(){return ${code}}`),
    ).not.toThrow();
  }
});

test("the overlay script avoids innerHTML so Trusted Types pages accept it, and still transpiles", () => {
  const script = overlay("a", "b");
  expect(script).not.toContain("innerHTML");
  expect(() =>
    new Bun.Transpiler({ loader: "js" }).transformSync(`function f(){${script}}`),
  ).not.toThrow();
});
