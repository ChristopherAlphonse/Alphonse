import { need } from "../../lib/errors.ts";
import { titleIn } from "./commit-prep.ts";

export type PrContent = { title: string; body: string };

const HEADING = /^(?:(?<hashes>#{1,6})[ \t]+(?<hashText>\S.*)|\*\*(?<boldText>[^*]+)\*\*:?)[ \t]*$/;
const TESTS_HEADING = /^(?:tests?|how to test|testing)\b/i;
const REVIEW_NOTES_HEADING = /^review notes\b/i;
const STATUS_LINE = /^STATUS:/;
const BOLD_LEVEL = 6;

type Heading = { level: number; text: string };

function headingOf(line: string): Heading | null {
  const groups = HEADING.exec(line)?.groups;
  if (!groups) {
    return null;
  }
  if (groups["hashes"]) {
    return { level: groups["hashes"].length, text: (groups["hashText"] ?? "").trim() };
  }
  return { level: BOLD_LEVEL, text: (groups["boldText"] ?? "").trim() };
}

/**
 * Title line to the end of the Tests section, without STATUS lines and Review notes.
 *
 * @throws Refused when the body has no `Title:` line or no Tests section.
 */
export function prContent(text: string): PrContent {
  const title = titleIn(text);
  need(title, "pr-body.md needs a `Title: type(scope): subject` line");
  const lines = text.split("\n").filter((line) => !STATUS_LINE.test(line));
  const titleAt = lines.findIndex((line) => titleIn(line) !== "");
  const kept: string[] = [];
  let skipLevel: number | null = null;
  let testsLevel: number | null = null;
  for (const line of lines.slice(titleAt + 1)) {
    const heading = headingOf(line);
    if (heading) {
      if (testsLevel !== null && heading.level <= testsLevel) {
        break;
      }
      if (skipLevel !== null && heading.level <= skipLevel) {
        skipLevel = null;
      }
      if (skipLevel === null && REVIEW_NOTES_HEADING.test(heading.text)) {
        skipLevel = heading.level;
      } else if (skipLevel === null && testsLevel === null && TESTS_HEADING.test(heading.text)) {
        testsLevel = heading.level;
      }
    }
    if (skipLevel === null) {
      kept.push(line);
    }
  }
  need(testsLevel !== null, "pr-body.md needs a Tests or How to Test section");
  return { title, body: kept.join("\n").trim() };
}
