import { short, type Tokens } from "@/board/sessions-data.ts";

const PERCENT = 100;

export function cacheHitPercent(tokens: Tokens): number | null {
  const allInput = tokens.input + tokens.cacheRead + tokens.cacheWrite;
  return allInput ? Math.round((tokens.cacheRead / allInput) * PERCENT) : null;
}

export function tokenLine(tokens: Tokens | null): string {
  if (!tokens) {
    return "";
  }
  const hit = cacheHitPercent(tokens);
  return [
    `${short(tokens.input)} in`,
    tokens.cacheWrite ? `${short(tokens.cacheWrite)} cache write` : "",
    tokens.cacheRead ? `${short(tokens.cacheRead)} cache read` : "",
    hit === null ? "" : `${hit}% cache hit`,
    `${short(tokens.output)} out`,
  ]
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
