import { afterAll, beforeEach, expect, spyOn, test } from "bun:test";
import { fetchRevalidated } from "../store/revalidate.ts";

const OK = 200;
const NOT_MODIFIED = 304;
const SERVER_ERROR = 500;

type Sent = { path: string; ifNoneMatch: string | null };

const sent: Sent[] = [];
let answers: Response[] = [];

const fakeFetch = Object.assign(
  (input: string | URL | Request, init?: RequestInit) => {
    const path = input instanceof Request ? input.url : String(input);
    sent.push({ path, ifNoneMatch: new Headers(init?.headers).get("If-None-Match") });
    const next = answers.shift();
    return next ? Promise.resolve(next) : Promise.reject(new Error("no answer queued"));
  },
  { preconnect: globalThis.fetch.preconnect },
);
const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(fakeFetch);
beforeEach(() => {
  sent.length = 0;
});
afterAll(() => fetchSpy.mockRestore());

const fresh = (body: string, etag: string) =>
  new Response(body, { status: OK, headers: { ETag: etag } });
const unchanged = (etag: string) =>
  new Response(null, { status: NOT_MODIFIED, headers: { ETag: etag } });

function failureOf(path: string): Promise<unknown> {
  return fetchRevalidated(path).then(
    () => null,
    (error: unknown) => error,
  );
}

test("the first GET sends no ETag; the next sends the one it got and a 304 returns the kept body", async () => {
  answers = [fresh("[1]", '"a"'), unchanged('"a"')];
  expect((await fetchRevalidated("/first")).text).toBe("[1]");
  const second = await fetchRevalidated("/first");
  expect(second.text).toBe("[1]");
  expect(second.response.status).toBe(NOT_MODIFIED);
  expect(sent).toEqual([
    { path: "/first", ifNoneMatch: null },
    { path: "/first", ifNoneMatch: '"a"' },
  ]);
});

test("a changed body replaces the kept one", async () => {
  answers = [fresh("[1]", '"a"'), fresh("[2]", '"b"'), unchanged('"b"')];
  await fetchRevalidated("/changes");
  expect((await fetchRevalidated("/changes")).text).toBe("[2]");
  expect((await fetchRevalidated("/changes")).text).toBe("[2]");
  expect(sent.at(-1)?.ifNoneMatch).toBe('"b"');
});

test("ETags are kept per path", async () => {
  answers = [fresh("jobs", '"j"'), fresh("stages", '"s"'), unchanged('"j"')];
  await fetchRevalidated("/jobs");
  await fetchRevalidated("/stages");
  expect((await fetchRevalidated("/jobs")).text).toBe("jobs");
  expect(sent.at(-1)).toEqual({ path: "/jobs", ifNoneMatch: '"j"' });
});

test("an error status throws and a 304 with nothing kept is not trusted", async () => {
  answers = [new Response("", { status: SERVER_ERROR })];
  expect(await failureOf("/broken")).toMatchObject({ message: "/broken: status 500" });
  answers = [unchanged('"x"')];
  expect(await failureOf("/never-seen")).toMatchObject({ message: "/never-seen: status 304" });
});
