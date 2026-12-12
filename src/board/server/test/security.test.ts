import { afterEach, expect, test } from "bun:test";
import { accessOf, cookieName, eq, secrets, sha, token } from "../security.ts";

const PORT = 8766;
const SESSION = "session-secret";

function req(headers: Record<string, string>): Request {
  return new Request(`http://127.0.0.1:${PORT}/`, { headers });
}
const good = {
  host: `127.0.0.1:${PORT}`,
  cookie: `${cookieName(PORT)}=${SESSION}`,
  "x-alphonse": "1",
};

afterEach(() => {
  secrets.session = "";
});

test("accessOf trusts a request with the right host, cookie and header", () => {
  secrets.session = SESSION;
  expect(accessOf(req(good), PORT)).toEqual({ hostOk: true, sessionOk: true, trusted: true });
});

test("accessOf accepts localhost as the host and rejects any other host or port", () => {
  secrets.session = SESSION;
  expect(accessOf(req({ ...good, host: `localhost:${PORT}` }), PORT).hostOk).toBe(true);
  for (const host of ["evil.example", `127.0.0.1:${PORT + 1}`, `127.0.0.1`, ""]) {
    const access = accessOf(req({ ...good, host }), PORT);
    expect(access.hostOk).toBe(false);
    expect(access.trusted).toBe(false);
  }
});

test("accessOf needs the custom header for trusted but not for sessionOk", () => {
  secrets.session = SESSION;
  const { "x-alphonse": _drop, ...noHeader } = good;
  expect(accessOf(req(noHeader), PORT)).toEqual({ hostOk: true, sessionOk: true, trusted: false });
  expect(accessOf(req({ ...good, "x-alphonse": "0" }), PORT).trusted).toBe(false);
});

test("accessOf rejects a wrong cookie, another port's cookie and a missing cookie", () => {
  secrets.session = SESSION;
  const wrong = { ...good, cookie: `${cookieName(PORT)}=other-secret` };
  const otherPort = { ...good, cookie: `${cookieName(PORT + 1)}=${SESSION}` };
  const { cookie: _drop, ...none } = good;
  for (const headers of [wrong, otherPort, none]) {
    expect(accessOf(req(headers), PORT).sessionOk).toBe(false);
  }
});

test("accessOf never matches an empty cookie against an unset session", () => {
  const empty = { ...good, cookie: `${cookieName(PORT)}=` };
  expect(accessOf(req(empty), PORT).sessionOk).toBe(false);
  expect(accessOf(req(good), PORT).sessionOk).toBe(false);
});

test("eq compares by value and length", () => {
  expect(eq("abc", "abc")).toBe(true);
  expect(eq("abc", "abd")).toBe(false);
  expect(eq("abc", "abcd")).toBe(false);
  expect(eq("", "")).toBe(true);
});

test("sha is the sha256 hex digest, for text and bytes alike", () => {
  const abc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
  expect(sha("abc")).toBe(abc);
  expect(sha(new TextEncoder().encode("abc"))).toBe(abc);
});

test("token is url-safe and differs on each call", () => {
  const first = token(16);
  expect(first).toMatch(/^[A-Za-z0-9_-]+$/);
  expect(token(16)).not.toBe(first);
});

test("cookieName is scoped to the port", () => {
  expect(cookieName(1)).not.toBe(cookieName(2));
});
