import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listDocs, readDoc } from "../docs.ts";
import { handler } from "../handler.ts";
import { cookieName, secrets } from "../security.ts";

const PORT = 8766;
const SESSION = "session-secret";
const HOST = { host: `127.0.0.1:${PORT}` };
const TRUSTED = { ...HOST, cookie: `${cookieName(PORT)}=${SESSION}`, "x-alphonse": "1" };
const call = handler({
  port: PORT,
  shutdown: () => {
    /* never stopped here */
  },
  stale: () => false,
  startBoard: () => Promise.resolve(null),
});
const get = (path: string, headers: Record<string, string>) =>
  call(new Request(`http://127.0.0.1:${PORT}${path}`, { headers }));

let root = "";

beforeEach(() => {
  secrets.session = SESSION;
  root = mkdtempSync(join(tmpdir(), "alphonse-docs-"));
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, "docs", "zeta.md"), "# Zeta page\n\nbody\n");
  writeFileSync(join(root, "docs", "alpha.md"), "intro\n\n# Alpha page\n");
  writeFileSync(join(root, "docs", "technical-handoff.md"), "# Handoff\n");
  writeFileSync(join(root, "docs", "Upper.md"), "# Not listed\n");
  writeFileSync(join(root, "docs", "notes.txt"), "# Not markdown\n");
  writeFileSync(join(root, "secret.md"), "# Outside docs\n");
});

afterEach(() => {
  secrets.session = "";
  rmSync(root, { recursive: true, force: true });
});

test("lists markdown pages with safe names, handoff first, titles from the first heading", () => {
  expect(listDocs(root)).toEqual([
    { name: "technical-handoff", title: "Handoff" },
    { name: "alpha", title: "Alpha page" },
    { name: "zeta", title: "Zeta page" },
  ]);
});

test("a page with no heading is titled by its name", () => {
  writeFileSync(join(root, "docs", "bare.md"), "no heading here\n");
  expect(listDocs(root).find((doc) => doc.name === "bare")?.title).toBe("bare");
});

test("reads a listed page and refuses every name the list does not hold", () => {
  expect(readDoc("zeta", root)).toEqual({
    name: "zeta",
    title: "Zeta page",
    text: "# Zeta page\n\nbody\n",
  });
  for (const name of [
    "",
    "../secret",
    "secret",
    "Upper",
    "notes",
    "zeta.md",
    "docs/zeta",
    "%2e%2e",
  ]) {
    expect(readDoc(name, root)).toBeNull();
  }
});

test("a missing docs folder lists nothing", () => {
  rmSync(join(root, "docs"), { recursive: true });
  expect(listDocs(root)).toEqual([]);
});

test("the docs routes need a trusted request", async () => {
  for (const path of ["/api/docs", "/api/doc?name=technical-handoff"]) {
    expect((await get(path, {})).status).toBe(403);
    expect((await get(path, HOST)).status).toBe(403);
  }
});

test("the skill's own docs are served, and an unknown or traversing name is 404", async () => {
  const list = await get("/api/docs", TRUSTED);
  expect(list.status).toBe(200);
  expect(await list.json()).toContainEqual({
    name: "technical-handoff",
    title: "Alphonse: technical handoff and due-diligence guide",
  });
  const page = await get("/api/doc?name=technical-handoff", TRUSTED);
  expect(page.status).toBe(200);
  expect(await page.text()).toContain("# Alphonse: technical handoff");
  for (const name of ["nope", "..%2FSKILL", "../SKILL"]) {
    expect((await get(`/api/doc?name=${name}`, TRUSTED)).status).toBe(404);
  }
});
