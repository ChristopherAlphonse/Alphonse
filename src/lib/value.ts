import { formatJson } from "./json.ts";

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

export const same = (left: unknown, right: unknown): boolean => {
  const isEitherMissing = left === undefined || right === undefined;
  return isEitherMissing
    ? left === right
    : formatJson(left, { sortKeys: true }) === formatJson(right, { sortKeys: true });
};

export const uniq = <Item>(items: Item[]): Item[] => [...new Set(items)];

export function shquote(text: string): string {
  if (text === "") {
    return "''";
  }
  if (/^[\p{L}\p{N}_@%+=:,./-]+$/u.test(text)) {
    return text;
  }
  return `'${text.replaceAll("'", `'"'"'`)}'`;
}

export function txt(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  return value == null ? "" : JSON.stringify(value);
}
export const parseObj = (line: string): Obj | null => {
  try {
    const parsed: unknown = JSON.parse(line);
    return isObj(parsed) ? parsed : null;
  } catch {
    return null;
  }
};
