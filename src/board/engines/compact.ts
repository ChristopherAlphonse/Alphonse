import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_FILE } from "../../lib/config.ts";
import { obj } from "../../lib/value.ts";
import { STATE, audit, config } from "../../job/state.ts";

const CHARS_PER_TOKEN = 4;
const PERCENT = 100;
const MAX_COMPACT_PCT = 95;
// A resumed chat slows and costs more as it grows. Past COMPACT_AT percent of the window, the chat is summarised and restarted.
// opencode and kiro report no usage and the window differs per model, so both are config keys (compact_at, compact_window).
const COMPACT_AT = 50;
const COMPACT_WINDOW = 200_000;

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
  const window = positive(cfg["compact_window"], COMPACT_WINDOW);
  return { at: (compactPct(cfg["compact_at"]) * window) / PERCENT, window };
}

export function compactSetting(): { auto_compact: boolean; compact_at: number } {
  const cfg = config();
  return { auto_compact: cfg["auto_compact"] !== false, compact_at: compactPct(cfg["compact_at"]) };
}

export function setAutoCompact(on: boolean): void {
  config();
  const path = join(STATE, CONFIG_FILE);
  const raw: unknown = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  mkdirSync(STATE, { recursive: true });
  writeFileSync(path, `${JSON.stringify({ ...obj(raw), auto_compact: on }, null, 2)}\n`);
  audit("auto-compact", "", on ? "on" : "off");
}
