import { mkdirSync } from "node:fs";
import { replaceFile } from "../../lib/plain-file.ts";
import { currentStage } from "../../lib/stage-env.ts";
import { join } from "node:path";
import { type Job, STATE, TERMINAL, allJobs, standingRules } from "../state.ts";

const OMITTED_NOTE_RESERVE = 200;
const MAX_IDS_CHARS = 180;

const RECENT = 3;
// Every new session pays for this text, so it is capped. Full briefs stay in job.json.
const HANDOFF_MAX = 4000;
const BRIEF_MAX = 200;
const ELLIPSIS = "…";

const clipTo = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - ELLIPSIS.length)}${ELLIPSIS}` : text;
const cut = (text: string): string => clipTo(text, BRIEF_MAX);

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

function buildHandoff(): string {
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
  const room = HANDOFF_MAX - size([...head, ...tail]) - OMITTED_NOTE_RESERVE;
  const body: string[] = [];
  const skipped: string[] = [];
  for (const job of open) {
    const lines = jobLines(job);
    if (!skipped.length && size([...body, ...lines]) + "\n".length <= room) {
      body.push(...lines);
    } else {
      skipped.push(job.id);
    }
  }
  if (skipped.length) {
    body.push(`- also open (see job.json): ${clipTo(skipped.join(", "), MAX_IDS_CHARS)}`);
  }
  return [...head, ...body, ...tail].join("\n").slice(0, HANDOFF_MAX);
}

/**
 * Prints the open jobs for a new session and saves them as `handoff.md`. Inside a stage pass it does
 * neither: a pass works on one job, which its prompt already names.
 */
export function cmdHandoff(): void {
  if (currentStage()) {
    return;
  }
  const text = buildHandoff();
  if (text) {
    mkdirSync(STATE, { recursive: true });
    replaceFile(join(STATE, "handoff.md"), text);
    process.stdout.write(text);
  }
}
