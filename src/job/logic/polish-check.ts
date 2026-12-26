import { join } from "node:path";
import { fingerprint } from "../repo/repo.ts";
import { CHECKS_FILE, type Job, jobdir, kv, repoOf, suffix } from "../state.ts";
import { type ChangedText } from "./diff-text.ts";
import { changedText } from "./silenced.ts";

const HASH_COMMENTS = new Set([".py", ".rb", ".php", ".ex", ".exs"]);
const HASH_COMMENT = /(?:^|\s)#(?!!)|"""|'''|(?:^|\s)\/[/*]/m;
const SLASH_COMMENT = /(?:^|\s|\{)\/[/*]|^\s*\*(?:\s|\/|$)|<!--/m;
const STRINGS = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;
const NAMED_CONSTANT = /\b[A-Z][A-Z0-9_]+\b[^=\n]*=/;
const BARE_NUMBER = /(?<![\w.$#])(?![01]\b(?!\.\d))\d/;
const BRACED_CONDITION =
  /\b(?:if|while)\s*\((?<condition>[\s\S]*?)\)\s*(?:\{|return\b|throw\b|$)/gm;
const COLON_CONDITION = /\b(?:if|elif|while)\b(?<condition>[^:\n]*):/g;
const JOINED = /&&|\|\||\band\b|\bor\b/g;
const UNNAMED_AFTER = 1;

const hasBareNumber = (block: string): boolean =>
  block
    .split("\n")
    .some((line) => !NAMED_CONSTANT.test(line) && BARE_NUMBER.test(line.replace(STRINGS, '""')));

const hasUnnamedCondition = (block: string): boolean =>
  [BRACED_CONDITION, COLON_CONDITION]
    .flatMap((pattern) => [...block.matchAll(pattern)])
    .some(({ groups }) => (groups?.["condition"]?.match(JOINED)?.length ?? 0) > UNNAMED_AFTER);

/**
 * Whether the added lines hold anything the polish stage could clean: a comment, or in source files
 * a number with no name or a condition that joins three or more parts. It reads text, not syntax,
 * so a doubtful line counts and the agent decides.
 */
export function hasPolishWork(files: ChangedText[], isTest: (path: string) => boolean): boolean {
  return files.some(({ path, added }) => {
    const comment = HASH_COMMENTS.has(suffix(path).toLowerCase()) ? HASH_COMMENT : SLASH_COMMENT;
    return added.some(
      (block) =>
        comment.test(block) ||
        (!isTest(path) && (hasBareNumber(block) || hasUnnamedCondition(block))),
    );
  });
}

/**
 * Whether a job can pass polish without an agent: its added lines hold nothing to clean, and its
 * worktree is still exactly what this round's gate passed, so no second gate is owed.
 */
export function canSkipPolish(job: Job): boolean {
  const cwd = job.worktree || repoOf(job);
  const gate = kv(join(jobdir(job.id), `round-${job.round}`, CHECKS_FILE));
  const isGated = gate["GATE"] === "PASS" && gate["TREE"] === fingerprint(cwd);
  if (!isGated) {
    return false;
  }
  const { files, isTest } = changedText(job, cwd);
  return !hasPolishWork(files, isTest);
}
