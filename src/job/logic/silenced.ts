import { type Job, baseOf } from "../state.ts";
import { sourceAndTests } from "./changes.ts";
import { checkConfigChanges } from "./check-config.ts";
import {
  BARE_PATCH,
  type ChangedText,
  diffOf,
  readChangedText,
  readFresh,
  splitChanged,
} from "./diff-text.ts";
import { allowedBySpec } from "./oracle.ts";

const DIRECTIVES = [
  "@ts-(?:ignore|nocheck|expect-error)",
  "(?:eslint|oxlint|tslint|stylelint|swiftlint|rubocop|pylint|shellcheck|phpcs|stryker)[-: \\t]*(?:disable|ignore)",
  "(?:biome|deno-lint)-ignore",
  "(?:istanbul|c8|v8|node:coverage)[ \\t]+(?:ignore|disable)",
  "(?:type|pyright):[ \\t]*ignore",
  "pragma:[ \\t]*no cover",
  "gitleaks:allow",
  "(?:nosemgrep|nosec|noqa|nolint|noinspection)\\b",
].join("|");
const SUPPRESSIONS = [
  new RegExp(`(?://|/\\*+|#|<!--)[ \\t]*(?:${DIRECTIVES})[^\\n]*`, "gi"),
  /(?:@(?:file:)?Suppress(?:Warnings)?\s*\(|#!?\[allow\(|#pragma warning disable|\[SuppressMessage\()[^\n]*/g,
];
const EMPTY_HANDLERS = [
  /\bcatch\s*(?:\([^)]*\)\s*)?\{\s*\}/g,
  /\.catch\(\s*\(?\s*\w*\s*\)?\s*=>\s*\{\s*\}\s*\)/g,
  /\bexcept\b[^\n:]*:\s*pass\b/g,
];
const STUBS = [
  /\bthrow (?:new )?\w+\(\s*["'`][^"'`\n]*\bnot (?:yet )?implemented[^\n]*/gi,
  /\b(?:throw new NotImplementedException|raise NotImplementedError|unimplemented!|todo!)[^\n]*/g,
  /\bpanic\("[^"\n]*\bnot (?:yet )?implemented[^\n]*/gi,
];

type Rule = { label: string; patterns: RegExp[]; covers: "source" | "source and tests" };

const RULES: Rule[] = [
  { label: "silenced check", patterns: SUPPRESSIONS, covers: "source and tests" },
  { label: "error swallowed by an empty handler", patterns: EMPTY_HANDLERS, covers: "source" },
  { label: "unfinished stub", patterns: STUBS, covers: "source" },
];

/** One added line or block that turns a check off or leaves work undone. */
export type Silenced = { label: string; path: string; text: string };

const matchesIn = (blocks: string[], patterns: RegExp[]): string[] =>
  blocks.flatMap((block) =>
    patterns.flatMap((pattern) =>
      [...block.matchAll(pattern)].map(([text]) => text.replace(/\s+/g, " ").trim()),
    ),
  );

/**
 * Finds what a change adds that would let it pass without being right: a suppression comment, an
 * empty error handler, a "not implemented" stub. Text the change also removes somewhere is a move,
 * not an addition, so it is not reported.
 */
export function findSilenced(files: ChangedText[], isTest: (path: string) => boolean): Silenced[] {
  return RULES.flatMap(({ label, patterns, covers }) => {
    const inScope = files.filter(({ path }) => covers === "source and tests" || !isTest(path));
    const moved = matchesIn(
      inScope.flatMap(({ removed }) => removed),
      patterns,
    );
    return inScope.flatMap(({ path, added }) =>
      matchesIn(added, patterns)
        .filter((text) => {
          const at = moved.indexOf(text);
          if (at < 0) {
            return true;
          }
          moved.splice(at, 1);
          return false;
        })
        .map((text) => ({ label, path, text })),
    );
  });
}

type JobChange = { files: ChangedText[]; isTest: (path: string) => boolean };

/** The added and removed text of every source and test file a job changed, new files included. */
export function changedText(job: Job, cwd: string): JobChange {
  const [source, tests] = sourceAndTests(job, cwd);
  const watched = new Set([...source, ...tests]);
  const base = baseOf(job);
  const { tracked, fresh } = splitChanged(cwd, base, (path) => watched.has(path));
  const newFiles = Object.entries(readFresh(cwd, fresh)).map(([path, text]) => ({
    path,
    added: [text],
    removed: [],
  }));
  return {
    files: [...readChangedText(diffOf(cwd, base, tracked, BARE_PATCH)), ...newFiles],
    isTest: (path) => tests.includes(path),
  };
}

/**
 * What the job's change silences or leaves unfinished and which check settings it changes, one line
 * each, minus files the approved spec names.
 */
export function silencedProblems(job: Job, cwd: string): string[] {
  const { files, isTest } = changedText(job, cwd);
  const allowed = allowedBySpec(job);
  return [
    ...checkConfigChanges(job, cwd)
      .filter((path) => !allowed(path))
      .map((path) => `check settings changed: ${path}`),
    ...findSilenced(files, isTest)
      .filter(({ path }) => !allowed(path))
      .map(({ label, path, text }) => `${label}: ${path}: ${text}`),
  ];
}
