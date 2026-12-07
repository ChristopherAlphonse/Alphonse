export const sleep = (ms: number): Promise<void> => Bun.sleep(ms);

const reason = (error: unknown): string => (error instanceof Error ? error.message : text(error));

/** For best-effort work (the overlay, answering a dialog on a page that just closed): a failure is logged, never thrown and never silent. */
export const logFailure =
  (what: string) =>
  (error: unknown): null => {
    console.log(`${what}: ${reason(error)}`);
    return null;
  };

export type Params = Record<string, unknown>;

/** Untrusted JSON in, a plain object out: anything that is not an object reads as empty. */
export const record = (value: unknown): Params =>
  typeof value === "object" && value !== null ? Object.fromEntries(Object.entries(value)) : {};

export const field = (source: Params, key: string): unknown => source[key];

export function text(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  return value === undefined ? "" : JSON.stringify(value);
}
