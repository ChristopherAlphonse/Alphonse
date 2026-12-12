import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { job, jobDir, makeRoot, readJob, removeRoot, setChatKey } from "./fixture.ts";

const KEY = "chat-key-1";
let root = "";
const chat = (args: string[]) => job(root, args, { ALPHONSE_CHAT_KEY: KEY });
const edit = (name: string, oldText: string, newText: string) =>
  chat(["edit", "e-1", name, oldText, newText]);
const specPath = () => join(jobDir(root, "e-1"), "spec.md");
const standingFile = () => join(root, ".planning", "alphonse", "standing.md");

beforeAll(() => {
  root = makeRoot();
  expect(job(root, ["create", "e-1", "Edit", "--quick"]).code).toBe(0);
  writeFileSync(specPath(), "STATUS: READY\n\nBuild the thing.\nBuild the thing twice.\n");
  writeFileSync(join(jobDir(root, "e-1"), "notes.txt"), "plain\n");
  setChatKey(root, KEY);
});
afterAll(() => removeRoot(root));

test("edit, standing changes and act are refused without the chat key", () => {
  for (const args of [
    ["edit", "e-1", "spec.md", "Build", "Make"],
    ["standing", "add", "be kind"],
    ["act", "on"],
  ]) {
    expect(job(root, args).code).not.toBe(0);
    expect(job(root, args, { ALPHONSE_CHAT_KEY: "wrong" }).code).not.toBe(0);
  }
  expect(readFileSync(specPath(), "utf8")).toContain("Build the thing.");
  expect(existsSync(standingFile())).toBe(false);
});

test("a chat key with no key file on disk is refused", () => {
  const bare = makeRoot();
  try {
    const r = job(bare, ["standing", "add", "x"], { ALPHONSE_CHAT_KEY: KEY });
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("chat bar");
  } finally {
    removeRoot(bare);
  }
});

test("edit replaces text that appears exactly once", () => {
  const r = edit("spec.md", "Build the thing twice.", "Build it once.");
  expect(r.code).toBe(0);
  expect(readFileSync(specPath(), "utf8")).toBe(
    "STATUS: READY\n\nBuild the thing.\nBuild it once.\n",
  );
});

test("edit refuses old text that is missing or appears more than once, and keeps the file", () => {
  const before = readFileSync(specPath(), "utf8");
  const none = edit("spec.md", "absent", "x");
  expect(none.code).not.toBe(0);
  expect(none.err).toContain("found 0");
  const many = edit("spec.md", "Build", "Make");
  expect(many.code).not.toBe(0);
  expect(many.err).toContain("found 2");
  expect(readFileSync(specPath(), "utf8")).toBe(before);
});

test("edit needs an old text that differs from the new one", () => {
  for (const [oldText, newText] of [
    ["", "x"],
    ["same", "same"],
  ]) {
    const r = edit("spec.md", oldText ?? "", newText ?? "");
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("edit needs the exact old text");
  }
});

test("edit refuses a change to a STATUS-style line", () => {
  const before = readFileSync(specPath(), "utf8");
  const r = edit("spec.md", "STATUS: READY", "STATUS: BLOCKED");
  expect(r.code).not.toBe(0);
  expect(r.err).toContain("steers the stages");
  expect(readFileSync(specPath(), "utf8")).toBe(before);
});

test("edit reaches only markdown files inside the job folder", () => {
  for (const name of [
    "../../../../../a.ts",
    "notes.txt",
    "missing.md",
    "../job.json",
    "/etc/hosts",
  ]) {
    const r = edit(name, "e", "f");
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("no job file");
  }
  expect(readFileSync(join(root, "a.ts"), "utf8")).toBe("export {};\n");
});

test("edit leaves no temp file behind", () => {
  expect(edit("spec.md", "Build it once.", "Build it.").code).toBe(0);
  const hidden = Array.from(
    new Bun.Glob(".edit-*").scanSync({ cwd: jobDir(root, "e-1"), dot: true }),
  );
  expect(hidden).toEqual([]);
});

test("edit to an approved spec re-stamps the approval hash so it stays valid", () => {
  const path = join(jobDir(root, "e-1"), "job.json");
  const data = readJob(root, "e-1");
  data.approvals = { spec: "2026-01-01T00:00:00Z", spec_sha: "0".repeat(64) };
  writeFileSync(path, JSON.stringify(data));
  expect(edit("spec.md", "Build it.", "Build it well.").code).toBe(0);
  expect(readJob(root, "e-1").approvals.spec_sha).toBe(
    createHash("sha256").update(readFileSync(specPath())).digest("hex"),
  );
});

test("standing rules start empty and list in order once added", () => {
  expect(job(root, ["standing"]).out.trim()).toBe("no standing rules");
  expect(chat(["standing", "add", "  keep   diffs  small "]).out.trim()).toBe(
    "standing rules now: 1",
  );
  chat(["standing", "add", "write tests"]);
  expect(job(root, ["standing"]).out.trim()).toBe("1. keep diffs small\n2. write tests");
  expect(readFileSync(standingFile(), "utf8")).toBe("- keep diffs small\n- write tests\n");
});

test("standing rm removes by 1-based number and refuses a number out of range", () => {
  for (const n of ["0", "3", "x", "-1", ""]) {
    const r = chat(["standing", "rm", n]);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("usage: standing");
  }
  expect(chat(["standing", "rm", "1"]).out.trim()).toBe("standing rules now: 1");
  expect(job(root, ["standing"]).out.trim()).toBe("1. write tests");
});

test("standing caps a rule at 300 characters and refuses an empty add or unknown verb", () => {
  chat(["standing", "add", "z".repeat(400)]);
  expect(job(root, ["standing"]).out).toContain(`2. ${"z".repeat(300)}\n`);
  expect(chat(["standing", "add", "   "]).code).not.toBe(0);
  expect(chat(["standing", "wipe", "1"]).code).not.toBe(0);
});

test("act takes only on or off, and on records a time about half an hour ahead", () => {
  expect(chat(["act", "maybe"]).err).toContain("usage: act on|off");
  const on = chat(["act", "on"]);
  expect(on.code).toBe(0);
  const until = /until (\S+)/.exec(on.out)?.[1] ?? "";
  expect(until).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  const minutes = (Date.parse(until) - Date.now()) / 60_000;
  expect(minutes).toBeGreaterThan(28);
  expect(minutes).toBeLessThanOrEqual(30);
  expect(readFileSync(join(root, ".planning", "alphonse", "act-until"), "utf8").trim()).toBe(until);
});

test("act off removes the file and works when it is already off", () => {
  expect(chat(["act", "off"]).out.trim()).toBe("act mode off");
  expect(existsSync(join(root, ".planning", "alphonse", "act-until"))).toBe(false);
  expect(chat(["act", "off"]).code).toBe(0);
});
