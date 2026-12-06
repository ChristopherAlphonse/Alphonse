import { readFileSync } from "node:fs";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Obj = { [key: string]: Json };

export const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
export const isArr = (v: unknown): v is Json[] => Array.isArray(v);
export const obj = (v: unknown): Obj => (isObj(v) ? v : {});
export const arr = (v: unknown): Json[] => (isArr(v) ? v : []);
export const strs = (v: unknown): string[] => arr(v).filter((x): x is string => typeof x === "string");

const ESCAPES: Record<string, string> = { '"': '\\"', "\\": "\\\\", "\n": "\\n", "\r": "\\r", "\t": "\\t", "\b": "\\b", "\f": "\\f" };

function quote(s: string): string {
  let out = '"';
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 0;
    if (ESCAPES[ch]) {
      out += ESCAPES[ch];
    } else if (code < 0x20 || code > 0x7e && code !== 0x7f) {
      for (let i = 0; i < ch.length; i++) {
        out += `\\u${ch.charCodeAt(i).toString(16).padStart(4, "0")}`;
      }
    } else {
      out += ch;
    }
  }
  return `${out}"`;
}

/** Python's json.dumps: ensure_ascii, `, ` and `: ` separators, indent and sort_keys. Needed so generated files and hashes match byte for byte. */
export function pyDumps(v: Json | undefined, indent = 0, sortKeys = false, level = 0): string {
  if (v === undefined || v === null) {
    return "null";
  }
  if (typeof v === "string") {
    return quote(v);
  }
  if (typeof v !== "object") {
    return String(v);
  }
  const pad = (n: number) => " ".repeat(indent * n);
  const open = indent ? `\n${pad(level + 1)}` : "";
  const sep = indent ? `,\n${pad(level + 1)}` : ", ";
  const close = indent ? `\n${pad(level)}` : "";
  if (Array.isArray(v)) {
    return v.length ? `[${open}${v.map((x) => pyDumps(x, indent, sortKeys, level + 1)).join(sep)}${close}]` : "[]";
  }
  const keys = sortKeys ? Object.keys(v).sort() : Object.keys(v);
  const body = keys.map((k) => `${quote(k)}: ${pyDumps(v[k], indent, sortKeys, level + 1)}`);
  return keys.length ? `{${open}${body.join(sep)}${close}}` : "{}";
}

export const same = (a: Json | undefined, b: Json | undefined): boolean => pyDumps(a, 0, true) === pyDumps(b, 0, true);

export const uniq = <T>(items: T[]): T[] => [...new Set(items)];

export function stripJsonc(text: string): Json {
  return JSON.parse(text.replace(/^\s*\/\/.*$/gm, ""));
}

/** {} when the file is missing or not JSON, like the Python read_json. */
export function readJson(path: string, jsonc = false): Json {
  try {
    const text = readFileSync(path, "utf8");
    return jsonc ? stripJsonc(text) : JSON.parse(text);
  } catch {
    return {};
  }
}

/** Python shlex.quote. */
export function shquote(s: string): string {
  return s === "" ? "''" : /^[\p{L}\p{N}_@%+=:,./-]+$/u.test(s) ? s : `'${s.replaceAll("'", `'"'"'`)}'`;
}
