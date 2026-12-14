import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SKILL_DIR } from "../../../job/state.ts";
import {
  BUNDLES,
  bundleBanner,
  bundleHash,
  dashboardSourceHash,
  dashboardSources,
} from "../dashboard-hash.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function skill(files: Record<string, string>, versions = { react: "19.0.0" }): string {
  const root = mkdtempSync(join(tmpdir(), "dashboard-hash-"));
  roots.push(root);
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ version: "1.0.0", devDependencies: versions }),
  );
  for (const [name, text] of Object.entries({ "tsconfig.json": "{}", ...files })) {
    mkdirSync(join(root, "dashboard", name, ".."), { recursive: true });
    writeFileSync(join(root, "dashboard", name), text);
  }
  return root;
}

test("sources are the .ts and .tsx files and tsconfig.json, without dist/ or tests", () => {
  const root = skill({
    "app.ts": "",
    "board/view.tsx": "",
    "dist/app.js": "",
    "test/app.test.ts": "",
    "board/test/view.test.tsx": "",
    "styles/base.css": "",
  });
  expect(dashboardSources(join(root, "dashboard"))).toEqual([
    "app.ts",
    "board/view.tsx",
    "tsconfig.json",
  ]);
});

test("the hash follows source text, file names and React's version, not the release version", () => {
  const base = dashboardSourceHash(skill({ "app.ts": "a" }));
  expect(dashboardSourceHash(skill({ "app.ts": "a" }))).toBe(base);
  expect(dashboardSourceHash(skill({ "app.ts": "b" }))).not.toBe(base);
  expect(dashboardSourceHash(skill({ "main.ts": "a" }))).not.toBe(base);
  expect(dashboardSourceHash(skill({ "app.ts": "a" }, { react: "19.1.0" }))).not.toBe(base);

  const root = skill({ "app.ts": "a" });
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ version: "2.0.0", devDependencies: { react: "19.0.0" } }),
  );
  expect(dashboardSourceHash(root)).toBe(base);
});

test("a banner's hash reads back, and a bundle without one has none", () => {
  expect(bundleHash(`${bundleBanner("abc123")}\nconsole.log(1);`)).toBe("abc123");
  expect(bundleHash("console.log(1);")).toBe("");
  expect(bundleHash("")).toBe("");
});

test("the committed bundles match the committed sources", () => {
  const hash = dashboardSourceHash(SKILL_DIR);
  for (const name of BUNDLES) {
    expect(bundleHash(readFileSync(join(SKILL_DIR, "dashboard", "dist", name), "utf8"))).toBe(hash);
  }
});
