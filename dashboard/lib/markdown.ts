import { createElement } from "@/lib/dom.ts";

const INLINE_PATTERN = new RegExp(
  [
    /`([^`]{1,2000})`/,
    /\*\*([^*]{1,2000})\*\*/,
    /\*([^*\s][^*]{0,1999})\*/,
    /\[([^\]]{1,2000})\]\((\S{1,2000}?)\)/,
  ]
    .map((part) => part.source)
    .join("|"),
  "g",
);
const TABLE_HEADER_AND_SEPARATOR_LINES = 2;
const LIST_ITEM_PATTERN = /^\s*([-*+]|\d+[.)])\s+/;
const BLOCK_START_PATTERN = /^(#{1,6}\s|`{3}|~{3}|\s*>)/;
const HTTP_PROTOCOLS: ReadonlySet<string> = new Set(["http:", "https:"]);

export function httpUrl(text: string): string | undefined {
  try {
    const url = new URL(text);
    return HTTP_PROTOCOLS.has(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}
const QUOTE_PREFIX_PATTERN = /^\s*>\s?/;
const MAX_QUOTE_DEPTH = 32;
const HEADING_TAGS = ["h1", "h2", "h3", "h4"] as const;

function lineAt(lines: readonly string[], index: number): string {
  return lines[index] ?? "";
}

function splitTableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\||(?<!\\)\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replaceAll("\\|", "|"));
}

function isTableSeparator(line: string): boolean {
  return splitTableCells(line).every((cell) => /^:?-+:?$/.test(cell));
}

function appendWrapped(tag: keyof HTMLElementTagNameMap, text: string, parent: ParentNode): void {
  const element = createElement(tag);
  appendInline(text, element);
  parent.append(element);
}

function appendInline(text: string, parent: ParentNode): void {
  const pattern = new RegExp(INLINE_PATTERN);
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    const [, code, strong, em, linkText = "", linkUrl] = match;
    const safeUrl = linkUrl === undefined ? undefined : httpUrl(linkUrl);
    if (match.index > lastIndex) {
      parent.append(text.slice(lastIndex, match.index));
    }
    if (code !== undefined) {
      parent.append(createElement("code", "", code));
    } else if (strong !== undefined) {
      appendWrapped("strong", strong, parent);
    } else if (em !== undefined) {
      appendWrapped("em", em, parent);
    } else if (safeUrl !== undefined) {
      const anchor = createElement("a", "", linkText);
      anchor.href = safeUrl;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      parent.append(anchor);
    } else if (linkUrl !== undefined) {
      const reference = createElement("a", "xref", linkText);
      reference.dataset["link"] = linkUrl;
      parent.append(reference);
    } else {
      parent.append(linkText);
    }
    lastIndex = pattern.lastIndex;
  }
  if (lastIndex < text.length) {
    parent.append(text.slice(lastIndex));
  }
}

function readCodeBlock(
  lines: string[],
  lineIndex: number,
  fence: string,
): [HTMLPreElement, number] {
  const language = lineAt(lines, lineIndex).slice(fence.length).trim().toLowerCase();
  const buffer: string[] = [];
  lineIndex++;
  while (lineIndex < lines.length && !lineAt(lines, lineIndex).startsWith(fence)) {
    buffer.push(lineAt(lines, lineIndex++));
  }
  const pre = createElement("pre", language === "mermaid" ? "mermaid" : "");
  pre.append(createElement("code", "", buffer.join("\n")));
  return [pre, lineIndex + 1];
}

function readQuoteBlock(
  lines: string[],
  lineIndex: number,
  lineOffset: number,
  quoteDepth: number,
): [HTMLQuoteElement, number] {
  const firstLine = lineIndex;
  const buffer: string[] = [];
  while (lineIndex < lines.length && QUOTE_PREFIX_PATTERN.test(lineAt(lines, lineIndex))) {
    buffer.push(lineAt(lines, lineIndex++).replace(QUOTE_PREFIX_PATTERN, ""));
  }
  const blockquote = createElement("blockquote");
  const innerSource = buffer.join("\n");
  if (quoteDepth >= MAX_QUOTE_DEPTH) {
    const paragraph = createElement("p");
    appendInline(innerSource, paragraph);
    blockquote.append(paragraph);
  } else {
    blockquote.append(renderMarkdown(innerSource, lineOffset + firstLine, quoteDepth + 1));
  }
  return [blockquote, lineIndex];
}

function isTableStart(lines: string[], lineIndex: number): boolean {
  return (
    lineAt(lines, lineIndex).includes("|") &&
    lineIndex + 1 < lines.length &&
    lineAt(lines, lineIndex + 1).includes("-") &&
    isTableSeparator(lineAt(lines, lineIndex + 1))
  );
}

function readTableBlock(lines: string[], lineIndex: number): [HTMLDivElement, number] {
  const rowOf = (line: string, tag: "th" | "td"): HTMLTableRowElement => {
    const tableRow = createElement("tr");
    for (const cell of splitTableCells(line)) {
      appendWrapped(tag, cell, tableRow);
    }
    return tableRow;
  };
  const table = createElement("table");
  table.append(rowOf(lineAt(lines, lineIndex), "th"));
  lineIndex += TABLE_HEADER_AND_SEPARATOR_LINES;
  while (
    lineIndex < lines.length &&
    lineAt(lines, lineIndex).includes("|") &&
    lineAt(lines, lineIndex).trim()
  ) {
    table.append(rowOf(lineAt(lines, lineIndex++), "td"));
  }
  const wrapper = createElement("div", "tw");
  wrapper.append(table);
  return [wrapper, lineIndex];
}

function readListBlock(
  lines: string[],
  lineIndex: number,
  lineOffset: number,
): [HTMLOListElement | HTMLUListElement, number] {
  const list = createElement(/^\s*\d/.test(lineAt(lines, lineIndex)) ? "ol" : "ul");
  while (lineIndex < lines.length && LIST_ITEM_PATTERN.test(lineAt(lines, lineIndex))) {
    const before = list.childElementCount;
    appendWrapped("li", lineAt(lines, lineIndex).replace(LIST_ITEM_PATTERN, ""), list);
    markSourceLines(list.children[before], lineIndex, lineIndex + 1, lineOffset);
    lineIndex++;
  }
  return [list, lineIndex];
}

function readParagraphBlock(lines: string[], lineIndex: number): [HTMLParagraphElement, number] {
  const buffer: string[] = [];
  while (
    lineIndex < lines.length &&
    lineAt(lines, lineIndex).trim() &&
    !BLOCK_START_PATTERN.test(lineAt(lines, lineIndex)) &&
    !LIST_ITEM_PATTERN.test(lineAt(lines, lineIndex))
  ) {
    buffer.push(lineAt(lines, lineIndex++));
  }
  if (!buffer.length) {
    buffer.push(lineAt(lines, lineIndex++));
  }
  const paragraph = createElement("p");
  appendInline(buffer.join(" "), paragraph);
  return [paragraph, lineIndex];
}

function markSourceLines(
  node: Element | undefined,
  first: number,
  end: number,
  lineOffset: number,
): void {
  if (!(node instanceof HTMLElement)) {
    return;
  }
  node.dataset["l1"] = String(lineOffset + first + 1);
  node.dataset["l2"] = String(lineOffset + Math.max(first + 1, end));
}

export function renderMarkdown(
  sourceText: string,
  lineOffset = 0,
  quoteDepth = 0,
): DocumentFragment {
  const root = document.createDocumentFragment();
  const lines = sourceText.replace(/\r\n?/g, "\n").split("\n");
  let lineIndex = 0;
  while (lineIndex < lines.length) {
    const line = lineAt(lines, lineIndex);
    let node: HTMLElement;
    const firstLine = lineIndex;
    if (!line.trim()) {
      lineIndex++;
      continue;
    }
    const [, fence] = /^(`{3,}|~{3,})/.exec(line) ?? [];
    const headingMatch =
      fence === undefined ? /^(?<hashes>#{1,6})\s(?<title>.*)$/.exec(line) : null;
    if (fence !== undefined) {
      [node, lineIndex] = readCodeBlock(lines, lineIndex, fence);
    } else if (headingMatch) {
      const level = Math.min(headingMatch.groups?.["hashes"]?.length ?? 1, HEADING_TAGS.length);
      const heading = createElement(HEADING_TAGS[level - 1] ?? "h4");
      appendInline((headingMatch.groups?.["title"] ?? "").trimStart(), heading);
      node = heading;
      lineIndex++;
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      node = createElement("hr");
      lineIndex++;
    } else if (/^\s*>/.test(line)) {
      [node, lineIndex] = readQuoteBlock(lines, lineIndex, lineOffset, quoteDepth);
    } else if (isTableStart(lines, lineIndex)) {
      [node, lineIndex] = readTableBlock(lines, lineIndex);
    } else if (LIST_ITEM_PATTERN.test(line)) {
      [node, lineIndex] = readListBlock(lines, lineIndex, lineOffset);
    } else {
      [node, lineIndex] = readParagraphBlock(lines, lineIndex);
    }
    markSourceLines(node, firstLine, Math.min(lineIndex, lines.length), lineOffset);
    root.append(node);
  }
  return root;
}
