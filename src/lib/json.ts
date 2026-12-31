import {
  chmodSync,
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

/** Spaces per nesting level for every JSON file Alphonse writes for people to read or diff. */
export const JSON_INDENT = 2;

const CLOSES_NEXT = /\s*[}\]]/y;

function dropTrailingCommas(text: string): string {
  let out = "";
  let inString = false;
  for (let index = 0; index < text.length; index++) {
    const char = text.charAt(index);
    if (inString) {
      out += char;
      if (char === "\\") {
        out += text.charAt(++index);
      } else if (char === '"') {
        inString = false;
      }
    } else if (char === ",") {
      CLOSES_NEXT.lastIndex = index + 1;
      out += CLOSES_NEXT.test(text) ? "" : char;
    } else {
      inString = char === '"';
      out += char;
    }
  }
  return out;
}

/** A comment that starts its own line. No JSON string can hold a raw newline, so none is cut. */
const COMMENT = /^\s*(?:\/\/.*$|\/\*[\s\S]*?\*\/)/gm;

export function stripJsonc(text: string): unknown {
  return JSON.parse(dropTrailingCommas(text.replace(COMMENT, "")));
}

function readParsed(path: string, parse: (text: string) => unknown): unknown {
  try {
    return parse(readFileSync(path, "utf8"));
  } catch {
    return {};
  }
}

/** Parses a JSON file; a missing or malformed file reads as `{}`. */
export const readJson = (path: string): unknown => readParsed(path, JSON.parse);

/** Like {@link readJson}, but allows trailing commas and comments that start their own line. */
export const readJsonc = (path: string): unknown => readParsed(path, stripJsonc);

const PRIVATE_FILE_MODE = 0o600;
const RADIX_36 = 36;
const RADIX_16 = 16;
const RANDOM_FRACTION_PREFIX = "0.";
const UNICODE_DIGITS = 4;
const FIRST_PRINTABLE = 0x20;
const LAST_PRINTABLE = 0x7e;

export function writePrivate(path: string, text: string, mode = PRIVATE_FILE_MODE): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Math.random().toString(RADIX_36).slice(RANDOM_FRACTION_PREFIX.length)}.tmp`;
  const fd = openSync(tmp, "wx", mode);
  try {
    try {
      writeFileSync(fd, text);
    } finally {
      closeSync(fd);
    }
    chmodSync(tmp, mode);
    renameSync(tmp, path);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

function unicodeEscape(ch: string): string {
  let out = "";
  for (let index = 0; index < ch.length; index++) {
    out += `\\u${ch.charCodeAt(index).toString(RADIX_16).padStart(UNICODE_DIGITS, "0")}`;
  }
  return out;
}

const SHORT_ESCAPES: Readonly<Record<string, string>> = {
  '"': '\\"',
  "\\": "\\\\",
  "\n": "\\n",
  "\r": "\\r",
  "\t": "\\t",
  "\b": "\\b",
  "\f": "\\f",
};

function quote(text: string): string {
  let out = '"';
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (Object.hasOwn(SHORT_ESCAPES, ch)) {
      out += SHORT_ESCAPES[ch];
    } else if (code < FIRST_PRINTABLE || code > LAST_PRINTABLE) {
      out += unicodeEscape(ch);
    } else {
      out += ch;
    }
  }
  return `${out}"`;
}

function compareKeys(
  [left]: readonly [string, unknown],
  [right]: readonly [string, unknown],
): number {
  return Buffer.compare(Buffer.from(left), Buffer.from(right));
}

const DEPTH_MAX = 256;

function isPlainObject(value: object): boolean {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Serialises a JSON value in the one format every Alphonse state file, log line and HTTP
 * body uses. Unlike `JSON.stringify`, compact output separates with `", "` and `": "`,
 * every character outside printable ASCII is written as `\uXXXX`, and `sortKeys` orders
 * keys by UTF-8 bytes, so equal values always produce equal text (callers compare and
 * hash that text). Changing the format rewrites every existing file on its next save.
 *
 * @throws {RangeError} for `NaN`, `Infinity`, or nesting deeper than 256 (including cycles).
 * @throws {TypeError} for `undefined`, functions, symbols, bigints and class instances,
 *   which `JSON.stringify` would drop or flatten silently.
 * @example
 * formatJson({ b: 1, a: "é" }, { sortKeys: true }); // '{"a": "\\u00e9", "b": 1}'
 */
export function formatJson(
  value: unknown,
  opts: { indent?: number; sortKeys?: boolean } = {},
): string {
  const { indent, sortKeys = false } = opts;
  const walk = (node: unknown, depth: number): string => {
    if (depth > DEPTH_MAX) {
      throw new RangeError("value is nested too deep, or refers to itself");
    }
    if (node === null) {
      return "null";
    }
    if (typeof node === "string") {
      return quote(node);
    }
    if (typeof node === "number") {
      if (!Number.isFinite(node)) {
        throw new RangeError(`cannot serialise ${node}`);
      }
      return JSON.stringify(node);
    }
    if (typeof node === "boolean") {
      return JSON.stringify(node);
    }
    const open = indent === undefined ? "" : `\n${" ".repeat(indent * (depth + 1))}`;
    const close = indent === undefined ? "" : `\n${" ".repeat(indent * depth)}`;
    const sep = indent === undefined ? ", " : `,${open}`;
    if (Array.isArray(node)) {
      return node.length
        ? `[${open}${node.map((item) => walk(item, depth + 1)).join(sep)}${close}]`
        : "[]";
    }
    if (typeof node === "object" && isPlainObject(node)) {
      const entries = Object.entries(node);
      if (sortKeys) {
        entries.sort(compareKeys);
      }
      return entries.length
        ? `{${open}${entries.map(([key, item]) => `${quote(key)}: ${walk(item, depth + 1)}`).join(sep)}${close}}`
        : "{}";
    }
    throw new TypeError(
      `cannot serialise ${typeof node === "object" ? "a class instance" : typeof node}`,
    );
  };
  return walk(value, 0);
}
