import { expect, test } from "bun:test";
import { cssFor, elementOrThrow, overlay } from "./page.ts";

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

test("the overlay script avoids innerHTML so Trusted Types pages accept it, and still transpiles", () => {
  const script = overlay("a", "b");
  expect(script).not.toContain("innerHTML");
  expect(() =>
    new Bun.Transpiler({ loader: "js" }).transformSync(`function f(){${script}}`),
  ).not.toThrow();
});
