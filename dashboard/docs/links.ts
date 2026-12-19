const MARKDOWN_EXT = ".md";
const SECTION_MARK = "#";

export type DocTarget = { doc: string; section: string };

export function slugify(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

export function uniqueSlugs(headings: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return headings.map((heading) => {
    const base = slugify(heading);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count ? `${base}-${count}` : base;
  });
}

export function resolveDocLink(
  href: string,
  current: string,
  known: readonly string[],
): DocTarget | null {
  const markIndex = href.indexOf(SECTION_MARK);
  const hasSection = markIndex !== -1;
  const path = hasSection ? href.slice(0, markIndex) : href;
  const section = hasSection ? href.slice(markIndex + SECTION_MARK.length) : "";
  if (!path) {
    return { doc: current, section };
  }
  const file = path.replace(/^(?:\.\/)+/, "").replace(/^\.\.\/docs\//, "");
  const isPageLink = file.endsWith(MARKDOWN_EXT) && !file.includes("/");
  const doc = isPageLink ? file.slice(0, -MARKDOWN_EXT.length) : "";
  return known.includes(doc) ? { doc, section } : null;
}
