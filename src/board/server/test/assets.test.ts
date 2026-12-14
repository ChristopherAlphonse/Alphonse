import { afterEach, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DASH_DIR, rebuildDashboard } from "../dashboard.ts";
import { mermaidLibrary, serveFrame, serveStatic } from "../assets.ts";

const ok = { hostOk: true, sessionOk: true, trusted: true };
const noSession = { hostOk: true, sessionOk: false, trusted: false };
const noHost = { hostOk: false, sessionOk: true, trusted: false };
const MERMAID = process.env["ALPHONSE_MERMAID"];
const dirs: string[] = [];

beforeAll(rebuildDashboard);

function lib(name: string, text = "// mermaid"): string {
  const dir = mkdtempSync(join(tmpdir(), "assets-test-"));
  dirs.push(dir);
  writeFileSync(join(dir, name), text);
  return join(dir, name);
}

afterEach(() => {
  if (MERMAID === undefined) {
    delete process.env["ALPHONSE_MERMAID"];
  } else {
    process.env["ALPHONSE_MERMAID"] = MERMAID;
  }
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("serveStatic refuses a request without the host or the session cookie", () => {
  const style = [...new Bun.Glob("*.css").scanSync(join(DASH_DIR, "styles"))][0] ?? "";
  expect(style).not.toBe("");
  expect(serveStatic(`styles/${style}`, ok).status).toBe(200);
  expect(serveStatic(`styles/${style}`, noSession).status).toBe(403);
  expect(serveStatic(`styles/${style}`, noHost).status).toBe(403);
});

test("serveStatic serves a stylesheet as text/css", async () => {
  const style = [...new Bun.Glob("*.css").scanSync(join(DASH_DIR, "styles"))][0] ?? "";
  const res = serveStatic(`styles/${style}`, ok);
  expect(res.headers.get("content-type")).toBe("text/css");
  expect((await res.text()).length).toBeGreaterThan(0);
});

test("serveStatic answers 403 for names outside the script and style patterns", () => {
  const names = [
    "../package.json",
    "..%2Fpackage.json",
    "styles/../index.html",
    "styles/../../package.json",
    "/etc/passwd",
    "index.html",
    "app.ts",
    "App.js",
    "-app.js",
    "app.js/",
    "sub/app.js",
    "styles/a.js",
    "styles/Upper.css",
    "styles/nested/a.css",
    "app.js\0.png",
    "",
  ];
  for (const name of names) {
    expect(serveStatic(name, ok).status).toBe(403);
  }
});

test("serveStatic answers 403 for a well-formed name that is not on disk", () => {
  expect(serveStatic("no-such-script.js", ok).status).toBe(403);
  expect(serveStatic("styles/no-such-style.css", ok).status).toBe(403);
});

test("serveFrame is guarded by the host only", () => {
  expect(serveFrame("mermaid.html", noHost).status).toBe(403);
  expect(serveFrame("mermaid.html", noSession).status).toBe(200);
});

test("serveFrame lets the page be framed by the board and sandboxes the script", async () => {
  process.env["ALPHONSE_MERMAID"] = lib("m.js");
  expect(serveFrame("mermaid.js", ok).headers.get("content-security-policy")).toContain(
    "sandbox allow-scripts",
  );
  const res = serveFrame("mermaid.html", ok);
  expect(res.headers.get("x-frame-options")).toBe("SAMEORIGIN");
  expect(res.headers.get("content-security-policy")).toContain("sandbox allow-scripts");
  expect(res.headers.get("content-security-policy")).toContain("style-src 'unsafe-inline'");
  expect(await res.text()).toContain("<");
});

test("serveFrame answers 404 for unknown names, including prototype keys and traversal", () => {
  for (const name of ["nope.js", "constructor", "__proto__", "toString", "../package.json", ""]) {
    expect(serveFrame(name, ok).status).toBe(404);
  }
});

test("serveFrame serves the user's Mermaid build from ALPHONSE_MERMAID", async () => {
  process.env["ALPHONSE_MERMAID"] = lib("mermaid.min.js", "// my mermaid");
  const res = serveFrame("mermaid.js", ok);
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("text/javascript");
  expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
  expect(await res.text()).toBe("// my mermaid");
});

test("serveFrame answers 404 for mermaid.js when no usable build is set", () => {
  delete process.env["ALPHONSE_MERMAID"];
  expect(serveFrame("mermaid.js", ok).status).toBe(404);
  process.env["ALPHONSE_MERMAID"] = lib("notes.txt");
  expect(serveFrame("mermaid.js", ok).status).toBe(404);
});

test("mermaidLibrary accepts only an existing .js file", () => {
  delete process.env["ALPHONSE_MERMAID"];
  expect(mermaidLibrary()).toBeNull();
  const path = lib("m.js");
  process.env["ALPHONSE_MERMAID"] = path;
  expect(mermaidLibrary()).toBe(path);
  process.env["ALPHONSE_MERMAID"] = join(path, "..", "missing.js");
  expect(mermaidLibrary()).toBeNull();
  process.env["ALPHONSE_MERMAID"] = join(path, "..");
  expect(mermaidLibrary()).toBeNull();
});

test("mermaidLibrary expands a leading ~ to HOME", () => {
  const path = lib("m.js");
  const home = join(path, "..");
  const saved = process.env["HOME"];
  process.env["HOME"] = home;
  process.env["ALPHONSE_MERMAID"] = "~/m.js";
  try {
    expect(mermaidLibrary()).toBe(path);
  } finally {
    process.env["HOME"] = saved;
  }
});

test("only the bundles are served, and a path that climbs out of dist is refused", () => {
  expect(serveStatic("app.js", ok).status).toBe(200);
  for (const name of [
    "editor/file.js",
    "editor/../../package.json",
    "../package.json",
    "editor",
    "editor//file.js",
    "editor/missing.js",
  ]) {
    expect(serveStatic(name, ok).status).toBe(403);
  }
});
