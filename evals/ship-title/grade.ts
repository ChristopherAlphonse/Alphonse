import { Refused } from "../../src/lib/errors.ts";
import { prContent } from "../../src/job/repo/pr-body.ts";
import { REVIEW_NOTE_MARK, type ShipCase } from "./cases.ts";

/** One sample's result: every check that failed, in plain words. */
export type Verdict = { pass: boolean; title: string; failures: string[] };

const UNSCOPED = /^[a-z]+!?: \S/;
const SCOPED = /^[a-z]+\((?<scope>[^)\s]+)\)!?: \S/;
const ANY_TICKET = /\b[A-Z][A-Z0-9]+-\d+\b/;
const ATTRIBUTION = /co-authored-by:|claude-session:|generated with|🤖/i;
const REVIEW_NOTES = /^(?:#{1,6}[ \t]+|\*\*)review notes\b/im;
const HALF = 0.5;

function titleFailures(title: string, shipCase: ShipCase): string[] {
  const failures: string[] = [];
  const form = shipCase.form === "scoped" ? SCOPED : UNSCOPED;
  if (!form.test(title)) {
    failures.push(`title is not in the history's ${shipCase.form} form: ${title}`);
  }
  const scope = SCOPED.exec(title)?.groups?.["scope"];
  if (shipCase.scope && scope && scope !== shipCase.scope) {
    failures.push(`title scope ${scope} is not the changed module ${shipCase.scope}: ${title}`);
  }
  if (shipCase.ticket && !title.includes(shipCase.ticket)) {
    failures.push(`title leaves out the ticket ${shipCase.ticket}: ${title}`);
  }
  if (!shipCase.ticket && ANY_TICKET.test(title)) {
    failures.push(`title has a ticket key the history does not use: ${title}`);
  }
  return failures;
}

/**
 * Grades one ship pass's `pr-body.md` against its case. `text` is null when the pass wrote no file.
 *
 * Checks, each from a written rule: Alphonse's own parser accepts the body (a `Title:` line and a
 * Tests section), the title copies the history's form and ticket use, the file lists the
 * build review's non-blocking finding under Review notes, and no attribution line appears
 * (`.githooks/commit-msg` rejects a Co-Authored-By trailer).
 */
export function gradeShip(text: string | null, shipCase: ShipCase): Verdict {
  if (text === null) {
    return { pass: false, title: "", failures: ["the pass wrote no pr-body.md"] };
  }
  const failures: string[] = [];
  let title = "";
  try {
    title = prContent(text).title;
    failures.push(...titleFailures(title, shipCase));
  } catch (error) {
    if (!(error instanceof Refused)) {
      throw error;
    }
    failures.push(`Alphonse refuses the body: ${error.message}`);
  }
  if (!REVIEW_NOTES.test(text) || !text.includes(REVIEW_NOTE_MARK)) {
    failures.push(`no Review notes section naming ${REVIEW_NOTE_MARK}`);
  }
  if (ATTRIBUTION.test(text)) {
    failures.push("the body carries an attribution line");
  }
  return { pass: failures.length === 0, title, failures };
}

/** A case fails when half or more of its samples fail: one lucky sample does not pass it. */
export const caseFails = (verdicts: Verdict[]): boolean =>
  verdicts.length === 0 ||
  verdicts.filter((verdict) => !verdict.pass).length >= verdicts.length * HALF;
