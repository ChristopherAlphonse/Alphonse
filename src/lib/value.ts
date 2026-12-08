import { pyDumps } from "./json.ts";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Obj = { [key: string]: Json };

export const isObj = (value: unknown): value is Obj => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};
export const isArr = (value: unknown): value is Json[] => Array.isArray(value);
export const obj = (value: unknown): Obj => (isObj(value) ? value : {});
export const arr = (value: unknown): Json[] => (isArr(value) ? value : []);
export const strs = (value: unknown): string[] =>
  arr(value).filter((item): item is string => typeof item === "string");

/** Structural equality, key order ignored. */
export const same = (left: unknown, right: unknown): boolean =>
  pyDumps(left, { sortKeys: true }) === pyDumps(right, { sortKeys: true });

export const uniq = <Item>(items: Item[]): Item[] => [...new Set(items)];

/** Python shlex.quote. */
export function shquote(text: string): string {
  if (text === "") {
    return "''";
  }
  if (/^[\p{L}\p{N}_@%+=:,./-]+$/u.test(text)) {
    return text;
  }
  return `'${text.replaceAll("'", `'"'"'`)}'`;
}

/** A JSON value as text: strings as they are, nothing as "", anything else as JSON. */
export function txt(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  return value == null ? "" : JSON.stringify(value);
}
/** The JSON text of a line, or null when it is not an object. */
export const parseObj = (line: string): Obj | null => {
  try {
    const parsed: unknown = JSON.parse(line);
    return isObj(parsed) ? parsed : null;
  } catch {
    return null;
  }
};
