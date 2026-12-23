import { short, type Tokens } from "@/board/sessions-data.ts";

const PERCENT = 100;

export function cacheHitPercent(tokens: Tokens): number | null {
  const allInput = tokens.input + tokens.cacheRead + tokens.cacheWrite;
  return allInput ? Math.round((tokens.cacheRead / allInput) * PERCENT) : null;
}

/** One labelled figure in a run's stats row. */
export interface Stat {
  label: string;
  value: string;
}

/**
 * A run's token figures as labelled stats, in and out first. Cache figures appear only when
 * the CLI reported cache use; a CLI without token counts (null) gives no stats.
 */
export function tokenStats(tokens: Tokens | null): Stat[] {
  if (!tokens) {
    return [];
  }
  const hit = cacheHitPercent(tokens);
  const stats = [
    { label: "In", value: short(tokens.input) },
    { label: "Out", value: short(tokens.output) },
    { label: "Cache read", value: tokens.cacheRead ? short(tokens.cacheRead) : "" },
    { label: "Cache write", value: tokens.cacheWrite ? short(tokens.cacheWrite) : "" },
    { label: "Cache hit", value: tokens.cacheRead && hit !== null ? `${hit}%` : "" },
  ];
  return stats.filter((stat) => stat.value);
}

/** The drawer header: how many runs, and every token they used as one total. */
export function totalLine(runs: number, tokens: Tokens): string {
  const total = tokens.input + tokens.cacheRead + tokens.cacheWrite + tokens.output;
  return [`${runs} ${runs === 1 ? "run" : "runs"}`, total ? `${short(total)} tokens` : ""]
    .filter(Boolean)
    .join(" · ");
}

const mixText = (segment: Record<string, number>): string =>
  Object.entries(segment)
    .toSorted(([, fewer], [, more]) => more - fewer)
    .map(([tool, calls]) => `${tool} ${calls}`)
    .join(", ") || "no tools";

export function toolMixLines(mix: Record<string, number>[]): string[] {
  if (mix.length <= 1) {
    return [];
  }
  return mix.map(
    (segment, index) =>
      `${index ? `After compaction ${index}` : "Before compaction"}: ${mixText(segment)}`,
  );
}
