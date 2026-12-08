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
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i);
    if (inString) {
      out += c;
      if (c === "\\") {
        out += text.charAt(++i);
      } else if (c === '"') {
        inString = false;
      }
    } else if (c === ",") {
      CLOSES_NEXT.lastIndex = i + 1;
      out += CLOSES_NEXT.test(text) ? "" : c;
    } else {
      inString = c === '"';
      out += c;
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

export function writePrivate(path: string, text: string, mode = 0o600): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  const fd = openSync(tmp, "wx", mode);
  try {
    try {
      writeFileSync(fd, text);
    } finally {
      closeSync(fd);
    }
    chmodSync(tmp, mode);
    renameSync(tmp, path);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

function unicodeEscape(ch: string): string {
  let out = "";
  for (let i = 0; i < ch.length; i++) {
    out += `\\u${ch.charCodeAt(i).toString(16).padStart(4, "0")}`;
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

function quote(s: string): string {
  let out = '"';
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 0;
    if (Object.hasOwn(SHORT_ESCAPES, ch)) {
      out += SHORT_ESCAPES[ch];
    } else if (code < 0x20 || code > 0x7e) {
      out += unicodeEscape(ch);
    } else {
      out += ch;
    }
  }
  return `${out}"`;
}

function compareKeys([a]: readonly [string, unknown], [b]: readonly [string, unknown]): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

const DEPTH_MAX = 256;

function isPlainObject(v: object): boolean {
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

export function pyDumps(
  value: unknown,
  opts: { indent?: number; sortKeys?: boolean } = {},
): string {
  const { indent, sortKeys = false } = opts;
  const walk = (v: unknown, depth: number): string => {
    if (depth > DEPTH_MAX) {
      throw new RangeError("value is nested too deep, or refers to itself");
    }
    if (v === null) {
      return "null";
    }
    if (typeof v === "string") {
      return quote(v);
    }
    if (typeof v === "number") {
      if (!Number.isFinite(v)) {
        throw new RangeError(`cannot serialise ${v}`);
      }
      return JSON.stringify(v);
    }
    if (typeof v === "boolean") {
      return JSON.stringify(v);
    }
    const open = indent === undefined ? "" : `\n${" ".repeat(indent * (depth + 1))}`;
    const close = indent === undefined ? "" : `\n${" ".repeat(indent * depth)}`;
    const sep = indent === undefined ? ", " : `,${open}`;
    if (Array.isArray(v)) {
      return v.length ? `[${open}${v.map((x) => walk(x, depth + 1)).join(sep)}${close}]` : "[]";
    }
    if (typeof v === "object" && isPlainObject(v)) {
      const entries = Object.entries(v);
      if (sortKeys) {
        entries.sort(compareKeys);
      }
      return entries.length
        ? `{${open}${entries.map(([k, x]) => `${quote(k)}: ${walk(x, depth + 1)}`).join(sep)}${close}}`
        : "{}";
    }
    throw new TypeError(
      `cannot serialise ${typeof v === "object" ? "a class instance" : typeof v}`,
    );
  };
  return walk(value, 0);
}
