import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_FILE } from "../../lib/config.ts";
import { obj } from "../../lib/value.ts";
import { STATE, audit, config } from "../../job/state.ts";

const CHARS_PER_TOKEN = 4;
const PERCENT = 100;
const MAX_COMPACT_PCT = 95;
const COMPACT_AT = 50;
const COMPACT_WINDOW_TOKENS = 200_000;
const JSON_INDENT = 2;

const chatTokens = new Map<string, number>();

export const estimate = (text: string): number => Math.ceil(text.length / CHARS_PER_TOKEN);
export const tokensOf = (session: string): number | undefined => chatTokens.get(session);
export const contextPct = (tokens: number, window: number): number =>
  Math.round((tokens * PERCENT) / window);

export function countTurn(old: string, now_: string, tokens: number): void {
  chatTokens.delete(old);
  if (now_) {
    chatTokens.set(now_, tokens);
  }
}

const positive = (value: unknown, dflt: number): number =>
  typeof value === "number" && value > 0 ? value : dflt;
const compactPct = (value: unknown): number =>
  Math.min(positive(value, COMPACT_AT), MAX_COMPACT_PCT);

export function compactLimits(): { at: number; window: number } {
  const cfg = config();
  const window = positive(cfg["compact_window"], COMPACT_WINDOW_TOKENS);
  return { at: (compactPct(cfg["compact_at"]) * window) / PERCENT, window };
}

export function compactSetting(): { auto_compact: boolean; compact_at: number } {
  const cfg = config();
  return { auto_compact: cfg["auto_compact"] !== false, compact_at: compactPct(cfg["compact_at"]) };
}

/** True for a whole percent the board may save as `compact_at`: 1 to 95. */
export const isCompactPct = (value: unknown): value is number =>
  Number.isInteger(value) && Number(value) >= 1 && Number(value) <= MAX_COMPACT_PCT;

/**
 * Saves `auto_compact`, and `compact_at` when `at` is given, to the project's config.json,
 * keeping every other key, then appends an `auto-compact` audit line.
 *
 * @example saveCompact({ on: true, at: 40 }) // audit detail "on at 40%"
 */
export function saveCompact({ on, at }: { on: boolean; at?: number }): void {
  config();
  const path = join(STATE, CONFIG_FILE);
  const raw: unknown = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  const threshold = at === undefined ? {} : { compact_at: at };
  mkdirSync(STATE, { recursive: true });
  writeFileSync(
    path,
    `${JSON.stringify({ ...obj(raw), auto_compact: on, ...threshold }, null, JSON_INDENT)}\n`,
  );
  audit("auto-compact", "", on ? `on at ${compactSetting().compact_at}%` : "off");
}
