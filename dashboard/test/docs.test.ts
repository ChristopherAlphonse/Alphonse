import { beforeEach, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveDocLink, slugify, uniqueSlugs } from "@/docs/links.ts";
import { docs, docsState, onDocsChange } from "@/docs/store.ts";
import { parseDocList, parseDocPage } from "@/docs/use-docs-data.ts";

const KNOWN = ["technical-handoff", "harnesses", "guard-hooks"];

test("headings get the anchor GitHub gives them", () => {
  expect(slugify("1. Executive summary")).toBe("1-executive-summary");
  expect(slugify("8. Decision records: pros, cons and alternatives")).toBe(
    "8-decision-records-pros-cons-and-alternatives",
  );
  expect(slugify("3.1 Build (Feature board)")).toBe("31-build-feature-board");
  expect(slugify("Bun instead of Node.js")).toBe("bun-instead-of-nodejs");
  expect(slugify("  `bin/guard` and   tabs ")).toBe("binguard-and---tabs");
});

test("repeated headings are numbered the way GitHub numbers them", () => {
  expect(uniqueSlugs(["Pros", "Cons", "Pros", "Pros"])).toEqual([
    "pros",
    "cons",
    "pros-1",
    "pros-2",
  ]);
});

test("links between docs pages resolve to a page and section", () => {
  expect(resolveDocLink("#7-security", "technical-handoff", KNOWN)).toEqual({
    doc: "technical-handoff",
    section: "7-security",
  });
  expect(resolveDocLink("harnesses.md", "technical-handoff", KNOWN)).toEqual({
    doc: "harnesses",
    section: "",
  });
  expect(resolveDocLink("./guard-hooks.md#gaps", "harnesses", KNOWN)).toEqual({
    doc: "guard-hooks",
    section: "gaps",
  });
  expect(resolveDocLink("../docs/harnesses.md", "x", KNOWN)).toEqual({
    doc: "harnesses",
    section: "",
  });
});

test("a link to anything the docs list does not hold stays inert", () => {
  for (const href of [
    "../SKILL.md",
    "../ASSURANCE_CASE.md",
    "nope.md",
    "sub/harnesses.md",
    "javascript:alert(1)",
    "harnesses",
  ]) {
    expect(resolveDocLink(href, "technical-handoff", KNOWN)).toBeNull();
  }
});

test("the docs API answers are checked before use", () => {
  expect(parseDocList([{ name: "a", title: "A" }, { name: 1 }, "x", null])).toEqual([
    { name: "a", title: "A" },
  ]);
  expect(parseDocList({ name: "a" })).toEqual([]);
  expect(parseDocPage({ name: "a", title: "A", text: "# A" })).toEqual({
    name: "a",
    title: "A",
    text: "# A",
  });
  expect(parseDocPage({ name: "a", title: "A" })).toBeNull();
  expect(parseDocPage(null)).toBeNull();
});

beforeEach(() => docs.close());

test("the docs store opens on the last page, moves between sections, and notifies once per change", () => {
  let calls = 0;
  const stop = onDocsChange(() => calls++);
  docs.show({ doc: "harnesses", section: "memory" });
  expect(docsState()).toEqual({ open: true, doc: "harnesses", section: "memory" });
  docs.show({ doc: "harnesses", section: "memory" });
  expect(calls).toBe(1);
  docs.close();
  expect(docsState()).toEqual({ open: false, doc: "harnesses", section: "" });
  docs.toggle();
  expect(docsState()).toEqual({ open: true, doc: "harnesses", section: "" });
  docs.toggle();
  expect(docsState().open).toBe(false);
  stop();
  docs.show();
  expect(calls).toBe(4);
});

test("every link between the shipped docs pages points at a page and heading that exist", () => {
  const dir = join(import.meta.dir, "..", "..", "docs");
  const pages = readdirSync(dir)
    .filter((file) => file.endsWith(".md"))
    // claude-hooks.md copies the upstream hooks reference, whose anchors name sections the copy leaves out.
    .filter((file) => file !== "claude-hooks.md")
    .map((file) => ({
      name: file.slice(0, -".md".length),
      text: readFileSync(join(dir, file), "utf8"),
    }));
  const known = pages.map((page) => page.name);
  const outsideFences = (text: string): string => text.replace(/^```[\s\S]*?^```/gm, "");
  const anchors = new Map(
    pages.map((page) => {
      const headings = [...outsideFences(page.text).matchAll(/^#{1,4} (.+)$/gm)].map(
        ([, heading = ""]) => heading.replaceAll("`", "").replaceAll("**", ""),
      );
      return [page.name, new Set(uniqueSlugs(headings))];
    }),
  );
  const broken = pages.flatMap((page) =>
    [...outsideFences(page.text).matchAll(/\]\(([^)\s]+)\)/g)].flatMap(([, href = ""]) => {
      const target = resolveDocLink(href, page.name, known);
      const isBroken = target && target.section && !anchors.get(target.doc)?.has(target.section);
      return isBroken ? [`${page.name}: ${href}`] : [];
    }),
  );
  expect(broken).toEqual([]);
});
