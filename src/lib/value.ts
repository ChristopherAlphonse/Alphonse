import { pyDumps } from "./json.ts";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Obj = { [key: string]: Json };

export const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);
export const isArr = (v: unknown): v is Json[] => Array.isArray(v);
export const obj = (v: unknown): Obj => (isObj(v) ? v : {});
export const arr = (v: unknown): Json[] => (isArr(v) ? v : []);
export const strs = (v: unknown): string[] =>
  arr(v).filter((x): x is string => typeof x === "string");

/** Structural equality, key order ignored. */
export const same = (a: unknown, b: unknown): boolean =>
  pyDumps(a, { sortKeys: true }) === pyDumps(b, { sortKeys: true });

export const uniq = <T>(items: T[]): T[] => [...new Set(items)];

/** Python shlex.quote. */
export function shquote(s: string): string {
  return s === ""
    ? "''"
    : /^[\p{L}\p{N}_@%+=:,./-]+$/u.test(s)
      ? s
      : `'${s.replaceAll("'", `'"'"'`)}'`;
}
