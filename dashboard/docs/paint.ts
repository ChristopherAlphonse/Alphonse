import { createElement } from "@/lib/dom.ts";
import { formatRoute } from "@/lib/route-format.ts";
import { renderMarkdown } from "@/lib/markdown.ts";
import { watchTableFit } from "@/lib/table-fit.ts";
import { enhanceMermaid } from "@/mermaid.ts";
import { resolveDocLink, uniqueSlugs } from "@/docs/links.ts";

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
    const target = resolveDocLink(reference.dataset["link"] ?? "", doc, known);
    if (target) {
      reference.href = formatRoute({ ...NO_ROUTE, ...target });
      reference.dataset["doc"] = target.doc;
      reference.dataset["section"] = target.section;
    }
  }
}

const COPIED_LABEL_MS = 1500;

async function copyCode(button: HTMLButtonElement, code: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(code);
    button.textContent = "Copied";
    setTimeout(() => (button.textContent = "Copy"), COPIED_LABEL_MS);
  } catch {
    button.textContent = "Copy failed";
  }
}

function addCopyButtons(article: HTMLElement): void {
  for (const pre of article.querySelectorAll<HTMLPreElement>("pre:not(.mermaid)")) {
    const code = pre.textContent;
    const button = createElement("button", "docs-copy", "Copy");
    button.type = "button";
    button.setAttribute("aria-label", "Copy code");
    button.addEventListener("click", () => void copyCode(button, code));
    const frame = createElement("div", "docs-code");
    pre.replaceWith(frame);
    frame.append(button, pre);
  }
}

export function paintDoc(
  article: HTMLElement,
  text: string,
  doc: string,
  known: readonly string[],
): OutlineItem[] {
  article.replaceChildren(renderMarkdown(text));
  addCopyButtons(article);
  const outline = linkHeadings(article);
  linkReferences(article, doc, known);
  void enhanceMermaid(article);
  watchTableFit(article);
  return outline;
}
