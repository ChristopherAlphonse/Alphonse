/** Matches the marker that opens a bulleted or numbered list item. */
export const LIST_ITEM_PATTERN = /^\s*([-*+]|\d+[.)])\s+/;

/** Matches a horizontal rule such as `---` or `* * *`. */
export const RULE_PATTERN = /^\s*([-*_])(\s*\1){2,}\s*$/;

const HEADING_FENCE_OR_QUOTE_PATTERN = /^(#{1,6}\s|`{3}|~{3}|\s*>)/;

/** True when `line` opens a heading, code fence, quote or list item, which ends a paragraph. */
export function interruptsParagraph(line: string): boolean {
  return HEADING_FENCE_OR_QUOTE_PATTERN.test(line) || LIST_ITEM_PATTERN.test(line);
}
