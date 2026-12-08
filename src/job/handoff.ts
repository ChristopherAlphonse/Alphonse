// `job handoff`: a plain-text checkpoint of the open work, built only from job state on disk. A session hook prints it,
// so a fresh session in claude, kiro or any CLI can continue where the last one stopped, with no model involved.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Job, STATE, TERMINAL, allJobs, standingRules } from "./state.ts";

const RECENT = 3;
// Every new session pays for this text, so it is capped. Full briefs stay in job.json.
export const HANDOFF_MAX = 4000;
export const BRIEF_MAX = 200;

const cut = (text: string): string =>
  text.length > BRIEF_MAX ? `${text.slice(0, BRIEF_MAX - 1)}…` : text;

const jobLines = (j: Job): string[] => [
  `- ${j.id}: ${j.title}`,
  `  stage ${j.stage}, round ${j.round}/${j.round_limit}${j.branch ? `, branch ${j.branch}` : ""}${j.worktree ? `, worktree ${j.worktree}` : ""}`,
  ...(j.note ? [`  note: ${cut(j.note)}`] : []),
  ...Object.entries(j.briefs ?? {}).map(([stage, text]) => `  brief for ${stage}: ${cut(text)}`),
  ...(j.review_blockers ?? []).map((b) => `  blocker in ${b.file}: ${cut(b.text)}`),
  ...(j.activity ?? []).slice(-RECENT).map((a) => `  ${a.ts} ${a.text}`),
];

/** The handoff text; empty when no job is open. */
export function buildHandoff(): string {
  const open = allJobs().filter((j) => !j.ended && !TERMINAL.has(j.stage));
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
    ...(rules.length ? ["", "Standing rules:", ...rules.map((r) => `- ${r}`)] : []),
    "",
  ];
  const size = (lines: string[]): number => lines.join("\n").length;
  // Room left for jobs, keeping space for the line that names the ones left out.
  const room = HANDOFF_MAX - size([...head, ...tail]) - 200;
  const body: string[] = [];
  const skipped: string[] = [];
  for (const j of open) {
    const lines = jobLines(j);
    if (!skipped.length && size([...body, ...lines]) + 1 <= room) {
      body.push(...lines);
    } else {
      skipped.push(j.id);
    }
  }
  if (skipped.length) {
    const ids = skipped.join(", ");
    body.push(`- also open (see job.json): ${ids.length > 180 ? `${ids.slice(0, 179)}…` : ids}`);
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
