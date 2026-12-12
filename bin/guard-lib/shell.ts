import { block } from "./block.ts";

const ESCAPE_WIDTH = 2; // a backslash and the character it escapes
const DOLLAR_PAREN_WIDTH = 2;
const OPERATOR = /&&|\|\||[;|&\n(){}]/y;

/** Split on shell operators outside quotes. `$(` and backticks run even inside double quotes, so they split there too. */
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
      current += command.slice(index, index + ESCAPE_WIDTH);
      index += ESCAPE_WIDTH;
      continue;
    } else if (command.startsWith("$(", index) || char === "`") {
      parts.push(current);
      current = "";
      index += char === "$" ? DOLLAR_PAREN_WIDTH : 1;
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

/** POSIX shlex.split: throws on an unclosed quote or a trailing backslash. */
function shlexSplit(source: string): string[] {
  const words: string[] = [];
  let current: string | null = null;
  let index = 0;
  while (index < source.length) {
    const char = source.charAt(index++);
    if (char === "'") {
      const end = source.indexOf("'", index);
      if (end < 0) {
        throw new Error("No closing quotation");
      }
      current = (current ?? "") + source.slice(index, end);
      index = end + 1;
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
