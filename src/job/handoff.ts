// `job handoff`: a plain-text checkpoint of the open work, built only from job state on disk. A session hook prints it,
// so a fresh session in claude, kiro or any CLI can continue where the last one stopped, with no model involved.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { now } from "../lib/time.ts";
import { type Job, STATE, TERMINAL, allJobs, standingRules } from "./state.ts";

const RECENT = 3;

const jobLines = (j: Job): string[] => [
  `- ${j.id}: ${j.title}`,
  `  stage ${j.stage}, round ${j.round}/${j.round_limit}${j.branch ? `, branch ${j.branch}` : ""}${j.worktree ? `, worktree ${j.worktree}` : ""}`,
  ...(j.note ? [`  note: ${j.note}`] : []),
  ...Object.entries(j.briefs ?? {}).map(([stage, text]) => `  brief for ${stage}: ${text}`),
  ...(j.review_blockers ?? []).map((b) => `  blocker in ${b.file}: ${b.text}`),
  ...(j.activity ?? []).slice(-RECENT).map((a) => `  ${a.ts} ${a.text}`),
];

/** The handoff text; empty when no job is open. */
export function buildHandoff(): string {
  const open = allJobs().filter((j) => !j.ended && !TERMINAL.has(j.stage));
  if (!open.length) {
    return "";
  }
  const rules = standingRules();
  return [
    `Alphonse handoff, written ${now()}. Job state is the source of truth under .planning/alphonse/jobs/; read it before acting.`,
    "",
    "Open jobs:",
    ...open.flatMap(jobLines),
    ...(rules.length ? ["", "Standing rules:", ...rules.map((r) => `- ${r}`)] : []),
    "",
  ].join("\n");
}

export function cmdHandoff(): void {
  const text = buildHandoff();
  if (text) {
    mkdirSync(STATE, { recursive: true });
    writeFileSync(join(STATE, "handoff.md"), text);
    process.stdout.write(text);
  }
}
