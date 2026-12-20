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
