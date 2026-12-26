import { block } from "./block.ts";

const BACKSLASH_ESCAPE_WIDTH = "\\x".length;
const NOT_FOUND = -1;
const OPERATOR = /&&|\|\||[;|&\n(){}]/y;

// `$(` and backticks run even inside double quotes, so they split there too.
export function splitCommands(command: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quote: string | null = null;
  let index = 0;
  while (index < command.length) {
    const char = command.charAt(index);
    if (quote === "'") {
      current += char;
      if (char === "'") {
        quote = null;
      }
    } else if (char === "\\") {
      current += command.slice(index, index + BACKSLASH_ESCAPE_WIDTH);
      index += BACKSLASH_ESCAPE_WIDTH;
      continue;
    } else if (command.startsWith("$(", index) || char === "`") {
      parts.push(current);
      current = "";
      index += char === "$" ? "$(".length : "`".length;
      continue;
    } else if (quote === '"') {
      current += char;
      if (char === '"') {
        quote = null;
      }
    } else if (char === "'" || char === '"') {
      current += char;
      quote = char;
    } else {
      OPERATOR.lastIndex = index;
      const operator = OPERATOR.exec(command);
      if (operator) {
        parts.push(current);
        current = "";
        const [matched = ""] = operator;
        index += matched.length;
        continue;
      }
      current += char;
    }
    index++;
  }
  if (quote) {
    block("a quote that never closes");
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean);
}

const QUOTE_TRACKING_IS_UNSAFE = /[\\`#\n]|\$\(|<</;
const QUOTED = /"[^"]*"|'[^']*'/g;

/** Whether quotes in this command can be paired by a plain scan. When false, count every `>` as a redirect. */
export const canTrackQuotes = (command: string): boolean => !QUOTE_TRACKING_IS_UNSAFE.test(command);

/** Blanks each `>` inside quotes, so `rg "a > b"` is not read as a write. Needs {@link canTrackQuotes}. */
export const maskQuotedRedirects = (command: string): string =>
  command.replace(QUOTED, (quoted) => quoted.replaceAll(">", "_"));

function readDoubleQuoted(source: string, start: number): [string, number] {
  let text = "";
  let index = start;
  while (index < source.length) {
    const next = source.charAt(index++);
    if (next === '"') {
      return [text, index];
    }
    if (next !== "\\") {
      text += next;
      continue;
    }
    if (index >= source.length) {
      throw new Error("No closing quotation");
    }
    const escaped = source.charAt(index++);
    text += escaped === '"' || escaped === "\\" ? escaped : `\\${escaped}`;
  }
  throw new Error("No closing quotation");
}

function shlexSplit(source: string): string[] {
  const words: string[] = [];
  let current: string | null = null;
  let index = 0;
  while (index < source.length) {
    const char = source.charAt(index++);
    if (char === "'") {
      const end = source.indexOf("'", index);
      if (end === NOT_FOUND) {
        throw new Error("No closing quotation");
      }
      current = (current ?? "") + source.slice(index, end);
      index = end + "'".length;
    } else if (char === '"') {
      const [text, next] = readDoubleQuoted(source, index);
      current = (current ?? "") + text;
      index = next;
    } else if (char === "\\") {
      if (index >= source.length) {
        throw new Error("No escaped character");
      }
      current = (current ?? "") + source.charAt(index++);
    } else if (" \t\r\n".includes(char)) {
      if (current !== null) {
        words.push(current);
      }
      current = null;
    } else {
      current = (current ?? "") + char;
    }
  }
  if (current !== null) {
    words.push(current);
  }
  return words;
}

export const words = (segment: string) => {
  try {
    return shlexSplit(segment);
  } catch {
    return segment.split(/\s+/).filter(Boolean); // a quote split across segments; plain words still show every flag
  }
};
