import { expect, test } from "bun:test";
import { esc, own, str } from "../util.ts";

test("own reads only the table's own keys, never the prototype chain", () => {
  const table = { a: 1 };
  expect(own(table, "a")).toBe(1);
  for (const key of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
    expect(own(table, key)).toBeUndefined();
  }
});

test("esc escapes the five HTML characters and leaves the rest", () => {
  expect(esc(`<a href="x">'&'</a>`)).toBe(
    "&lt;a href=&quot;x&quot;&gt;&#x27;&amp;&#x27;&lt;/a&gt;",
  );
  expect(esc("plain")).toBe("plain");
  expect(esc("&lt;")).toBe("&amp;lt;");
});

test("str returns a string field and an empty string for anything else", () => {
  expect(str({ a: "x" }, "a")).toBe("x");
  expect(str({ a: 1 }, "a")).toBe("");
  expect(str({ a: null }, "a")).toBe("");
  expect(str({}, "a")).toBe("");
});
