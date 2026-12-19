import { expect, test } from "bun:test";
import { httpUrl } from "@/lib/markdown.ts";

test("httpUrl keeps http and https links in their canonical form", () => {
  expect(httpUrl("https://example.com/a b")).toBe("https://example.com/a%20b");
  expect(httpUrl("HTTP://example.com")).toBe("http://example.com/");
});

test("httpUrl rejects script, data and relative targets", () => {
  expect(httpUrl("javascript:alert(1)")).toBeUndefined();
  expect(httpUrl(" javascript:alert(1)")).toBeUndefined();
  expect(httpUrl("data:text/html,<script>1</script>")).toBeUndefined();
  expect(httpUrl("/docs/page")).toBeUndefined();
  expect(httpUrl("")).toBeUndefined();
});
