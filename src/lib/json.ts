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

const CLOSES_NEXT = /\s*[}\]]/y;

/** Drop the commas before a closing bracket that JSONC allows (the formatter writes them), never inside a string. */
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

export function stripJsonc(text: string): unknown {
  return JSON.parse(dropTrailingCommas(text.replace(/^\s*\/\/.*$/gm, "")));
}

export function readJson(path: string, jsonc = false): unknown {
  try {
    const text = readFileSync(path, "utf8");
    return jsonc ? stripJsonc(text) : JSON.parse(text);
  } catch {
    return {};
  }
}

const PRIVATE_FILE_MODE = 0o600;
const RADIX_36 = 36;
const RADIX_16 = 16;
const UNICODE_DIGITS = 4;
const FIRST_PRINTABLE = 0x20;
const LAST_PRINTABLE = 0x7e;

export function writePrivate(path: string, text: string, mode = PRIVATE_FILE_MODE): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Math.random().toString(RADIX_36).slice(2)}.tmp`;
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

export function pyDumps(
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
