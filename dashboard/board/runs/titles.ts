import type { Run } from "@/board/sessions-data.ts";

export const STAGE_SOURCES = new Set(["stage", "probe"]);

export function runTitle(run: Run, job: string): string {
  const what = STAGE_SOURCES.has(run.source) ? run.stage || run.source : run.source;
  return job || !run.job ? what : `${what} · ${run.job}`;
}
