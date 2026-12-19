const MARKDOWN_EXT = ".md";
const SECTION_MARK = "#";

/** A place in the docs: a page name and, optionally, a heading's slug on it. */
export type DocTarget = { doc: string; section: string };

/**
 * Turns a heading into the anchor slug GitHub gives it, so links written for GitHub
 * (`#7-security-architecture`) land on the same heading in the board.
 *
 * @example slugify("8. Decision records: pros, cons") === "8-decision-records-pros-cons"
 */
export function slugify(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

/** Slugs for a page's headings in order, suffixing repeats `-1`, `-2` as GitHub does. */
export function uniqueSlugs(headings: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return headings.map((heading) => {
    const base = slugify(heading);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count ? `${base}-${count}` : base;
  });
}

/**
 * Resolves a relative markdown link from one docs page to a place in the docs.
 *
 * Handles `#section`, `page.md`, `page.md#section` and `./` or `../docs/` prefixes.
 * Returns null for a link that names no listed page (such as `../SKILL.md`), so the
 * caller leaves it inert rather than navigating somewhere the board does not serve.
 */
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
