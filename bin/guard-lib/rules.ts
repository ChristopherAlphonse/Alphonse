export type Rules = {
  deny: string[];
  ask: string[];
  allow: string[];
  no_write: string[];
  write_only: string[];
};
export type Args = Record<string, unknown>;

export const isRecord = (v: unknown): v is Args =>
  typeof v === "object" && v !== null && !Array.isArray(v);
export const isStrings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");

/** A rules file missing any list is a crash, so the guard blocks (the Python guard raised KeyError). */
export function parseRules(raw: unknown): Rules {
  if (isRecord(raw)) {
    const { deny, ask, allow, no_write: noWrite, write_only: writeOnly } = raw;
    if (
      isStrings(deny) &&
      isStrings(ask) &&
      isStrings(allow) &&
      isStrings(noWrite) &&
      isStrings(writeOnly)
    ) {
      return { deny, ask, allow, no_write: noWrite, write_only: writeOnly };
    }
  }
  throw new TypeError("bad rules");
}
