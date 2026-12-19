import { formatRoute } from "@/lib/route-format.ts";
import { renderMarkdown } from "@/lib/markdown.ts";
import { enhanceMermaid } from "@/mermaid.ts";
import { resolveDocLink, uniqueSlugs } from "@/docs/links.ts";

/** One entry of the "On this page" outline. */
export type OutlineItem = { id: string; text: string; level: number };

const HEADINGS = "h1, h2, h3, h4";
const OUTLINE_LEVELS = new Set(["H2", "H3"]);
const HEADING_LEVEL_AT = 1;
const NO_ROUTE = { board: "", job: "", file: "", filter: "all", sessions: false } as const;

function linkHeadings(article: HTMLElement): OutlineItem[] {
  const headings = [...article.querySelectorAll<HTMLElement>(HEADINGS)];
  const slugs = uniqueSlugs(headings.map((heading) => heading.textContent));
  return headings.flatMap((heading, index) => {
    const id = slugs[index] ?? "";
    heading.id = id;
    return OUTLINE_LEVELS.has(heading.tagName)
      ? [{ id, text: heading.textContent, level: Number(heading.tagName.charAt(HEADING_LEVEL_AT)) }]
      : [];
  });
}

function linkReferences(article: HTMLElement, doc: string, known: readonly string[]): void {
  for (const reference of article.querySelectorAll<HTMLAnchorElement>("a.xref")) {
    const target = resolveDocLink(reference.dataset["href"] ?? "", doc, known);
    if (target) {
      reference.href = formatRoute({ ...NO_ROUTE, ...target });
      reference.dataset["doc"] = target.doc;
      reference.dataset["section"] = target.section;
    }
  }
}

/**
 * Renders a docs page into the article element: GitHub-style heading anchors, links
 * between pages turned into board routes, and Mermaid diagrams drawn where available.
 * Returns the h2 and h3 headings for the outline.
 */
export function paintDoc(
  article: HTMLElement,
  text: string,
  doc: string,
  known: readonly string[],
): OutlineItem[] {
  article.replaceChildren(renderMarkdown(text));
  const outline = linkHeadings(article);
  linkReferences(article, doc, known);
  void enhanceMermaid(article);
  return outline;
}
