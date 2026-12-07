import { expect, test } from "bun:test";
import { cssFor, elementOrThrow } from "./page.ts";

test("an @N ref becomes an attribute selector, anything else passes through", () => {
  expect(cssFor("@3")).toBe('[data-browse-ref="3"]');
  expect(cssFor("#save")).toBe("#save");
});

test("a selector with quotes and backslashes still builds a valid script", () => {
  expect(() => new Function(`return ${elementOrThrow('a[title="x\\"]\\')}`)).not.toThrow();
});
