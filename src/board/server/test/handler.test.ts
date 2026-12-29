import { afterEach, beforeEach, expect, test } from "bun:test";
import { cookieName, secrets } from "../security.ts";
import { handler, lastRequest } from "../handler.ts";

const PORT = 8766;
const SESSION = "session-secret";
const ctx = {
  port: PORT,
  shutdown: () => {
    /* never stopped here */
  },
  stale: () => false,
  startBoard: () => Promise.resolve(null),
};
const call = handler(ctx);

const HOST = { host: `127.0.0.1:${PORT}` };
const COOKIE = { cookie: `${cookieName(PORT)}=${SESSION}` };
const TRUSTED = { ...HOST, ...COOKIE, "x-alphonse": "1" };

function req(method: string, path: string, headers: Record<string, string>, body?: string) {
  return new Request(`http://127.0.0.1:${PORT}${path}`, { method, headers, body });
}

beforeEach(() => {
  secrets.session = SESSION;
});
afterEach(() => {
  secrets.session = "";
});

test("every request stamps lastRequest, so the idle timer sees it", async () => {
  lastRequest.at = 0;
  await call(req("GET", "/api/boards", {}));
  expect(lastRequest.at).toBeGreaterThan(0);
});

test("methods other than GET and POST get 403, even when trusted", async () => {
  for (const method of ["PUT", "DELETE", "PATCH"]) {
    expect((await call(req(method, "/api/compact", TRUSTED, "{}"))).status).toBe(403);
  }
});

test("POST is refused unless host, cookie and header all check out", async () => {
  const body = JSON.stringify({ on: "not a boolean" });
  const cases = [
    { ...HOST, ...COOKIE },
    { ...HOST, "x-alphonse": "1" },
    { ...COOKIE, "x-alphonse": "1" },
    { host: "evil.example", ...COOKIE, "x-alphonse": "1" },
    {},
  ];
  for (const headers of cases) {
    expect((await call(req("POST", "/api/compact", headers, body))).status).toBe(403);
  }
});

test("a trusted POST reaches the route, which rejects a non-boolean compact setting", async () => {
  const res = await call(req("POST", "/api/compact", TRUSTED, JSON.stringify({ on: "yes" })));
  expect(res.status).toBe(400);
});

test("a trusted POST to an unknown path or board is 404", async () => {
  for (const path of ["/api/nope", "/api/nope/act", "/api/build/nope", "/api/constructor/act"]) {
    expect((await call(req("POST", path, TRUSTED, "{}"))).status).toBe(404);
  }
});

test("a trusted POST with a broken, non-object or oversized body is refused", async () => {
  expect((await call(req("POST", "/api/compact", TRUSTED, "{nope"))).status).toBe(400);
  expect((await call(req("POST", "/api/compact", TRUSTED, "[1]"))).status).toBe(400);
  expect((await call(req("POST", "/api/compact", TRUSTED, '{"id":5}'))).status).toBe(400);
  const big = { ...TRUSTED, "content-length": "70000" };
  expect((await call(req("POST", "/api/compact", big, "{}"))).status).toBe(413);
});

test("GET API routes need a trusted request", async () => {
  expect((await call(req("GET", "/api/boards", {}))).status).toBe(403);
  expect((await call(req("GET", "/api/boards", HOST))).status).toBe(403);
  expect((await call(req("GET", "/api/boards", { ...HOST, ...COOKIE }))).status).toBe(403);
  const res = await call(req("GET", "/api/boards", TRUSTED));
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual([
    { id: "build", label: "Feature" },
    { id: "review", label: "Code review" },
    { id: "prove", label: "Acceptance" },
    { id: "security", label: "Security audit" },
  ]);
});

test("GET of an unknown API path or board is 404 for a trusted request", async () => {
  for (const path of ["/api/nope", "/api/nope/jobs", "/api/build/nope", "/api/constructor/jobs"]) {
    expect((await call(req("GET", path, TRUSTED))).status).toBe(404);
  }
});

test("GET of a board file without a valid job is 404", async () => {
  for (const query of ["", "?job=../x&name=spec.md", "?job=nope&name=spec.md"]) {
    expect((await call(req("GET", `/api/build/file${query}`, TRUSTED))).status).toBe(404);
  }
});

test("the page and assets are guarded by host and session, not the custom header", async () => {
  expect((await call(req("GET", "/", {}))).status).toBe(403);
  expect((await call(req("GET", "/", HOST))).status).toBe(403);
  expect((await call(req("GET", "/static/app.js", HOST))).status).toBe(403);
  expect((await call(req("GET", "/static/..%2Fpackage.json", { ...HOST, ...COOKIE }))).status).toBe(
    403,
  );
});

test("the frame route needs only the host", async () => {
  expect((await call(req("GET", "/frame/mermaid.html", {}))).status).toBe(403);
  expect((await call(req("GET", "/frame/mermaid.html", HOST))).status).toBe(200);
  expect((await call(req("GET", "/frame/nope.js", HOST))).status).toBe(404);
});

test("the favicon needs the host and draws the dot badge on request", async () => {
  expect((await call(req("GET", "/favicon-build.svg", {}))).status).toBe(403);
  const plain = await call(req("GET", "/favicon-build.svg", HOST));
  expect(plain.headers.get("content-type")).toBe("image/svg+xml");
  const dotted = await (await call(req("GET", "/favicon-build.svg?dot=1", HOST))).text();
  expect(dotted).toContain('cx="19"');
  expect(await plain.text()).not.toContain('cx="19"');
});

test("a request for a path under /static/ never falls through to the API", async () => {
  expect((await call(req("GET", "/static/api/boards", TRUSTED))).status).toBe(403);
});

test("board jobs and stages answer 304 when the client already holds the current body", async () => {
  for (const path of ["/api/build/jobs", "/api/build/stages"]) {
    const first = await call(req("GET", path, TRUSTED));
    const etag = first.headers.get("etag") ?? "";
    expect(first.status).toBe(200);
    const again = await call(req("GET", path, { ...TRUSTED, "if-none-match": etag }));
    expect(again.status).toBe(304);
    expect(await again.text()).toBe("");
    const stale = await call(req("GET", path, { ...TRUSTED, "if-none-match": '"old"' }));
    expect(stale.status).toBe(200);
  }
});

test("a 304 for jobs still carries the dist stamp the page uses to reload itself", async () => {
  const first = await call(req("GET", "/api/build/jobs", TRUSTED));
  const etag = first.headers.get("etag") ?? "";
  const again = await call(req("GET", "/api/build/jobs", { ...TRUSTED, "if-none-match": etag }));
  expect(again.headers.get("x-dist")).toBe(first.headers.get("x-dist"));
});

test("the sessions routes need a trusted request and answer lists; a bad run id is 404", async () => {
  for (const path of ["/api/runs", "/api/runs?job=x", "/api/tick-log", "/api/audit?job=x"]) {
    expect((await call(req("GET", path, HOST))).status).toBe(403);
    const res = await call(req("GET", path, TRUSTED));
    expect(res.status).toBe(200);
    expect(Array.isArray(await res.json())).toBe(true);
  }
  for (const id of ["", "../../audit", "2026-01-01T00-00-00Z-1"]) {
    expect((await call(req("GET", `/api/run?id=${id}`, TRUSTED))).status).toBe(404);
  }
});
