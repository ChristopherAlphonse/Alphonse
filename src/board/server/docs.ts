import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { SKILL_DIR } from "../../job/state.ts";

const DOC_NAME = /^[a-z0-9][a-z0-9-]*$/;
const MARKDOWN = ".md";
const HEADING = /^#\s+(?<title>.+)$/m;
const FIRST = [
  "technical-handoff",
  "problem",
  "board-ui",
  "bot",
  "workflows",
  "stages",
  "architecture",
  "tick-loop",
  "harnesses",
  "models",
  "guard-hooks",
  "components",
  "dashboard",
  "browser-skill",
  "browser",
  "vscode-extension",
  "data-and-state",
  "locking",
  "security",
  "browser-security",
  "decisions",
  "operations",
  "cli-reference",
  "config-reference",
  "quality",
  "supply-chain",
  "dependencies",
  "releases",
  "risks",
  "glossary",
  "evidence",
];

export type DocEntry = { name: string; title: string };
export type Doc = DocEntry & { text: string };

const docsDir = (root: string): string => join(root, "docs");

const titleOf = (text: string, name: string): string =>
  HEADING.exec(text)?.groups?.["title"]?.trim() ?? name;

function rank(name: string): number {
  const index = FIRST.indexOf(name);
  return index === -1 ? FIRST.length : index;
}

export function listDocs(root = SKILL_DIR): DocEntry[] {
  const dir = docsDir(root);
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir)
    .filter((file) => file.endsWith(MARKDOWN))
    .map((file) => file.slice(0, -MARKDOWN.length))
    .filter((name) => DOC_NAME.test(name))
    .map((name) => ({
      name,
      title: titleOf(readFileSync(join(dir, `${name}${MARKDOWN}`), "utf8"), name),
    }))
    .toSorted(
      (left, right) =>
        rank(left.name) - rank(right.name) || left.title.localeCompare(right.title, "en"),
    );
}

export function readDoc(name: string, root = SKILL_DIR): Doc | null {
  const entry = listDocs(root).find((doc) => doc.name === name);
  if (!entry) {
    return null;
  }
  return { ...entry, text: readFileSync(join(docsDir(root), `${name}${MARKDOWN}`), "utf8") };
}
