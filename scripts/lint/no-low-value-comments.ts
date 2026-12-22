type Position = { line: number; column: number };
type Comment = { type: "Line" | "Block"; value: string; loc: { start: Position; end: Position } };
type SourceCode = { getAllComments(): Comment[]; lines: string[] };
type Context = {
  filename: string;
  sourceCode: SourceCode;
  report(problem: { loc: { start: Position; end: Position }; message: string }): void;
};
type Group = { comments: Comment[]; lines: string[] };

const TS_FILE = /\.[cm]?tsx?$/u;
const DIRECTIVE =
  /^\s*(?:(?:oxlint|eslint)-|@ts-|prettier-ignore|biome-ignore|c8 |istanbul |#(?:end)?region)/u;
const DIVIDER_LINE = /^(?:[-=*#~_/+]{3,}.*|.*[-=*#~_]{3,})$/u;
const TEST_STEP = /^(?:arrange|act|assert|given|when|then)\s*[:.]?$/iu;
const TASK_MARKER = /\b(?:TODO|FIXME|XXX|HACK)\b/u;
const TASK_LINK = /#\d+|https?:\/\//u;
const BARE_ISSUE_REF = /(?<![\w/&#-])#[1-9]\d{2,4}(?![\w-])/u;
const CODE_SPAN = /`[^`]*`/gu;
const MAX_COMMENT_LINES = 4;
const LICENSE = /^!|@license|\bcopyright\b|\bSPDX-License-Identifier\b/iu;
const JSDOC_TYPE = /^@(?:param|returns?|type|typedef)\s+\{/u;
const EMPTY_JSDOC_TAG = /^@(?:param(?:\s+\[?[\w$.]+\]?)?|returns?)$/u;
const COMMENTED_CODE =
  /^(?:(?:(?:const|let|var)\s+[\w${}[\], ]+=.*|import\s.+\sfrom\s+["'].+["']|(?:await\s+|return\s+)?[\w$.]+\(.*\)|[\w$.[\]]+\s*=\s*.+);|(?:if|for|while|switch)\s*\(.*\)\s*\{|\}(?:\s*else\s*\{)?)$/u;
const DECLARATION =
  /^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+)?(?:static\s+)?(?:readonly\s+)?(?:(?:const|let|var|function\*?|class|interface|type|enum)\s+)?([A-Za-z_$][\w$]*)\s*[?!]?\s*[:=(<{]/u;
const RESTATE_MAX_WORDS = 6;
const MIN_STEM_LENGTH = 4;
const FILLER_WORDS = new Set(
  "a an the of for to in on at by with from and or is are be this that it its as get set return create new current value given whether".split(
    " ",
  ),
);

const stem = (word: string): string =>
  word.length >= MIN_STEM_LENGTH ? word.replace(/([^s])s$/u, "$1") : word;
const words = (text: string): string[] =>
  (text.toLowerCase().match(/[a-z0-9]+/gu) ?? [])
    .filter((word) => !FILLER_WORDS.has(word))
    .map(stem)
    .filter((word) => !FILLER_WORDS.has(word));
const identifierWords = (name: string): string[] =>
  words(name.replace(/([a-z0-9])([A-Z])/gu, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/gu, "$1 $2"));

const commentLines = (comment: Comment): string[] =>
  comment.value
    .split("\n")
    .map((line) => line.replace(/^\s*\*?\s?/u, "").trim())
    .filter((line) => line !== "");

const isDocBlock = (comment: Comment): boolean =>
  comment.type === "Block" && comment.value.startsWith("*");

function groupComments(comments: Comment[]): Group[] {
  const groups: Group[] = [];
  for (const comment of comments) {
    const current = groups.at(-1);
    const previous = current?.comments.at(-1);
    const continues =
      current !== undefined &&
      comment.type === "Line" &&
      previous?.type === "Line" &&
      previous.loc.end.line === comment.loc.start.line - 1 &&
      previous.loc.start.column === comment.loc.start.column;
    if (continues) {
      current.comments.push(comment);
      current.lines.push(...commentLines(comment));
    } else {
      groups.push({ comments: [comment], lines: commentLines(comment) });
    }
  }
  return groups;
}

function restatesNextName(source: SourceCode, lastLine: number, lines: string[]): boolean {
  if (lines.some((line) => line.startsWith("@"))) {
    return false;
  }
  const name = DECLARATION.exec(source.lines[lastLine] ?? "")?.[1];
  if (name === undefined) {
    return false;
  }
  const content = words(lines.join(" "));
  if (content.length === 0 || content.length > RESTATE_MAX_WORDS) {
    return false;
  }
  const nameWords = new Set(identifierWords(name));
  return content.every((word) => nameWords.has(word));
}

function problem(context: Context, { comments, lines }: Group): string | null {
  const [first] = comments;
  const last = comments.at(-1);
  const text = comments.map((comment) => comment.value).join("\n");
  const isDirective = comments.some((comment) => DIRECTIVE.test(comment.value));
  if (!first || !last || !lines.length || isDirective) {
    return null;
  }
  const isLine = first.type === "Line";
  const isTypeScript = TS_FILE.test(context.filename);
  if (lines.some((line) => DIVIDER_LINE.test(line))) {
    return "Drop the section divider; split the file or let the code's structure show the grouping.";
  }
  if (isLine && lines.length === 1 && TEST_STEP.test(lines[0] ?? "")) {
    return "Drop the test step label.";
  }
  if (TASK_MARKER.test(text) && !TASK_LINK.test(text)) {
    return "Link the issue that tracks this, or drop the marker.";
  }
  const namesBareIssue = BARE_ISSUE_REF.test(text.replace(CODE_SPAN, ""));
  if (!TASK_MARKER.test(text) && namesBareIssue) {
    return "Drop the PR or issue number; git history records it. Keep the reason.";
  }
  if (isTypeScript && lines.some((line) => JSDOC_TYPE.test(line))) {
    return "Drop the JSDoc type; TypeScript already has it.";
  }
  if (lines.some((line) => EMPTY_JSDOC_TAG.test(line))) {
    return "Drop the JSDoc tag that has no description.";
  }
  if (isLine && lines.every((line) => COMMENTED_CODE.test(line))) {
    return "Delete commented-out code; git keeps the history.";
  }
  if (restatesNextName(context.sourceCode, last.loc.end.line, lines)) {
    return "Drop the comment; it only repeats the name below it. Say why, or say nothing.";
  }
  const isLongWhy = !isDocBlock(first) && lines.length > MAX_COMMENT_LINES && !LICENSE.test(text);
  if (isLongWhy) {
    return `Cut this to ${MAX_COMMENT_LINES} lines or fewer: keep the constraint, drop the background.`;
  }
  return null;
}

/**
 * Reports comments that carry nothing the code does not: section dividers, test step labels,
 * unlinked TODOs, bare PR numbers, JSDoc types, empty tags, commented-out code, comments that
 * repeat the next declaration's name, and `//` or `/* *\/` comments over four lines. TSDoc blocks
 * are exempt from the length limit, since AGENTS.md asks for full TSDoc on exports.
 *
 * Ported from T3 Code's `no-low-value-comments` (MIT, see `THIRD_PARTY_NOTICES.md` beside this file).
 */
export const noLowValueComments = {
  meta: {
    type: "suggestion",
    docs: { description: "Disallow comments that only repeat the code or divide sections" },
  },
  create: (context: Context) => ({
    Program: () => {
      for (const group of groupComments(context.sourceCode.getAllComments())) {
        const message = problem(context, group);
        const [first] = group.comments;
        const last = group.comments.at(-1);
        if (message && first && last) {
          context.report({ loc: { start: first.loc.start, end: last.loc.end }, message });
        }
      }
    },
  }),
};
