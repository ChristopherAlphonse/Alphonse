import { expect, test } from "bun:test";
import {
  badRequest,
  forbidden,
  HTML,
  jsonRes,
  JS,
  notFound,
  revalidatable,
  send,
} from "../http.ts";

test("revalidatable answers 200 with an ETag, then 304 without a body once the ETag matches", async () => {
  const first = revalidatable('{"a":1}', null, { "X-Dist": "7" });
  const etag = first.headers.get("etag") ?? "";
  expect(first.status).toBe(200);
  expect(etag).toMatch(/^"[0-9a-f]+"$/);
  expect(first.headers.get("cache-control")).toBe("no-store");

  const again = revalidatable('{"a":1}', etag, { "X-Dist": "7" });
  expect(again.status).toBe(304);
  expect(await again.text()).toBe("");
  expect(again.headers.get("etag")).toBe(etag);
  expect(again.headers.get("x-dist")).toBe("7");
  expect(again.headers.get("cache-control")).toBe("no-store");

  const changed = revalidatable('{"a":2}', etag);
  expect(changed.status).toBe(200);
  expect(changed.headers.get("etag")).not.toBe(etag);
});

test("send adds the no-store and anti-sniffing headers to every reply", () => {
  const res = send(200, "x", "text/plain");
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(res.headers.get("x-frame-options")).toBe("DENY");
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
});

test("send defaults to JSON and puts the CSP only on HTML", () => {
  expect(send(200, "{}").headers.get("content-type")).toBe("application/json");
  expect(send(200, "{}").headers.get("content-security-policy")).toBeNull();
  expect(send(200, "console.log(1)", JS).headers.get("content-security-policy")).toBeNull();
  const csp = send(200, "<p>", HTML).headers.get("content-security-policy") ?? "";
  expect(csp).toContain("default-src 'none'");
  expect(csp).toContain("frame-ancestors 'none'");
});

test("send lets extra headers override the defaults", () => {
  const res = send(200, "x", HTML, { "X-Frame-Options": "SAMEORIGIN", "X-Extra": "1" });
  expect(res.headers.get("x-frame-options")).toBe("SAMEORIGIN");
  expect(res.headers.get("x-extra")).toBe("1");
});

test("send keeps the CSP a reply brings and adds the page CSP only when none is given", () => {
  const own = send(200, "x", HTML, { "Content-Security-Policy": "sandbox" });
  expect(own.headers.get("content-security-policy")).toBe("sandbox");
  expect(send(200, "x", HTML).headers.get("content-security-policy")).toContain("frame-ancestors");
});

test("send passes bytes through unchanged", async () => {
  const bytes = new Uint8Array([0, 255, 10]);
  expect(new Uint8Array(await send(200, bytes).arrayBuffer())).toEqual(bytes);
});

test("jsonRes serialises objects and passes strings through", async () => {
  expect(await jsonRes(200, { a: 1 }).json()).toEqual({ a: 1 });
  expect(await jsonRes(200, "[1,2]").text()).toBe("[1,2]");
});

test("the error helpers carry the right status and an empty JSON body", async () => {
  for (const [res, status] of [
    [forbidden(), 403],
    [notFound(), 404],
    [badRequest(), 400],
  ] as const) {
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({});
  }
});
