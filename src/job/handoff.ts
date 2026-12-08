// `job handoff`: a plain-text checkpoint of the open work, built only from job state on disk. A session hook prints it,
// so a fresh session in claude, kiro or any CLI can continue where the last one stopped, with no model involved.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Job, STATE, TERMINAL, allJobs, standingRules } from "./state.ts";

const OMITTED_NOTE_RESERVE = 200;
const MAX_IDS_CHARS = 180;

const RECENT = 3;
// Every new session pays for this text, so it is capped. Full briefs stay in job.json.
export const HANDOFF_MAX = 4000;
export const BRIEF_MAX = 200;

const cut = (text: string): string =>
  text.length > BRIEF_MAX ? `${text.slice(0, BRIEF_MAX - 1)}…` : text;

const jobLines = (job: Job): string[] => [
  `- ${job.id}: ${job.title}`,
  `  stage ${job.stage}, round ${job.round}/${job.round_limit}${job.branch ? `, branch ${job.branch}` : ""}${job.worktree ? `, worktree ${job.worktree}` : ""}`,
  ...(job.note ? [`  note: ${cut(job.note)}`] : []),
  ...Object.entries(job.briefs ?? {}).map(([stage, text]) => `  brief for ${stage}: ${cut(text)}`),
  ...(job.review_blockers ?? []).map(
    (finding) => `  blocker in ${finding.file}: ${cut(finding.text)}`,
  ),
  ...(job.activity ?? []).slice(-RECENT).map((entry) => `  ${entry.ts} ${entry.text}`),
];

/** The handoff text; empty when no job is open. */
export function buildHandoff(): string {
  const open = allJobs().filter((job) => !job.ended && !TERMINAL.has(job.stage));
  if (!open.length) {
    return "";
  }
  const rules = standingRules();
  const head = [
    "Alphonse handoff. Job state is the source of truth under .planning/alphonse/jobs/; read it before acting.",
    "",
    "Open jobs:",
  ];
  const tail = [
    ...(rules.length ? ["", "Standing rules:", ...rules.map((rule) => `- ${rule}`)] : []),
    "",
  ];
  const size = (lines: string[]): number => lines.join("\n").length;
  // Room left for jobs, keeping space for the line that names the ones left out.
  const room = HANDOFF_MAX - size([...head, ...tail]) - OMITTED_NOTE_RESERVE;
  const body: string[] = [];
  const skipped: string[] = [];
  for (const job of open) {
    const lines = jobLines(job);
    if (!skipped.length && size([...body, ...lines]) + 1 <= room) {
      body.push(...lines);
    } else {
      skipped.push(job.id);
    }
  }
  if (skipped.length) {
    const ids = skipped.join(", ");
    body.push(
      `- also open (see job.json): ${ids.length > MAX_IDS_CHARS ? `${ids.slice(0, MAX_IDS_CHARS - 1)}…` : ids}`,
    );
  }
  return [...head, ...body, ...tail].join("\n").slice(0, HANDOFF_MAX);
}

export function cmdHandoff(): void {
  const text = buildHandoff();
  if (text) {
    mkdirSync(STATE, { recursive: true });
    writeFileSync(join(STATE, "handoff.md"), text);
    process.stdout.write(text);
  }
}
