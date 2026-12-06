import {
  chmodSync,
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { dirname } from "node:path";

/** Drop whole-line `//` comments and parse. Matches Python `strip_jsonc`; a trailing comment is not stripped. */
export function stripJsonc(text: string): unknown {
  return JSON.parse(text.replace(/^\s*\/\/.*$/gm, ""));
}

/** The parsed file, or `{}` when it is missing or not valid JSON. Matches Python `read_json`. */
export function readJson(path: string, jsonc = false): unknown {
  try {
    const text = readFileSync(path, "utf8");
    return jsonc ? stripJsonc(text) : JSON.parse(text);
  } catch {
    return {};
  }
}

/** Write through a temp file in the same folder, then rename, so a reader never sees half a file. */
export function writePrivate(path: string, text: string, mode = 0o600): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  const fd = openSync(tmp, "wx", mode);
  try {
    writeSync(fd, text);
  } catch (e) {
    closeSync(fd);
    unlinkSync(tmp);
    throw e;
  }
  closeSync(fd);
  chmodSync(tmp, mode); // the open mode is masked by umask
  renameSync(tmp, path);
}

function unicodeEscape(ch: string): string {
  let out = "";
  for (let i = 0; i < ch.length; i++) out += `\\u${ch.charCodeAt(i).toString(16).padStart(4, "0")}`;
  return out;
}

function quote(s: string): string {
  let out = '"';
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === '"') out += '\\"';
    else if (ch === "\\") out += "\\\\";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (ch === "\b") out += "\\b";
    else if (ch === "\f") out += "\\f";
    else if (code < 0x20 || code > 0x7e) {
      if (code === 0x7f) out += ch;
      else out += unicodeEscape(ch);
    } else out += ch;
  }
  return `${out}"`;
}

/**
 * JSON text byte for byte like Python's `json.dumps(value, indent=..., sort_keys=...)`: `", "` and `": "` separators,
 * non-ASCII escaped. State files written by both implementations then diff clean. Numbers: integers only match
 * (Python prints `1.0` where JavaScript prints `1`).
 */
export function pyDumps(
  value: unknown,
  opts: { indent?: number; sortKeys?: boolean } = {},
): string {
  const { indent, sortKeys = false } = opts;
  const walk = (v: unknown, depth: number): string => {
    if (v === null || v === undefined) return "null";
    if (typeof v === "string") return quote(v);
    if (typeof v === "number" || typeof v === "boolean") return JSON.stringify(v);
    const open = indent === undefined ? "" : `\n${" ".repeat(indent * (depth + 1))}`;
    const close = indent === undefined ? "" : `\n${" ".repeat(indent * depth)}`;
    const sep = indent === undefined ? ", " : `,${open}`;
    if (Array.isArray(v)) {
      return v.length ? `[${open}${v.map((x) => walk(x, depth + 1)).join(sep)}${close}]` : "[]";
    }
    if (typeof v === "object") {
      const entries = Object.entries(v);
      if (sortKeys) entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      return entries.length
        ? `{${open}${entries.map(([k, x]) => `${quote(k)}: ${walk(x, depth + 1)}`).join(sep)}${close}}`
        : "{}";
    }
    throw new TypeError(`cannot serialise ${typeof v}`);
  };
  return walk(value, 0);
}
