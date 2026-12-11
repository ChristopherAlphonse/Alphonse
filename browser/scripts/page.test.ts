import { expect, test } from "bun:test";
// @ts-expect-error plain JS module shared with the extension
import { checkScript } from "../extension/policy.js";
import { cssFor, elementOrThrow, handoffCard, overlay, removeHandoffCard } from "./page.ts";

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
