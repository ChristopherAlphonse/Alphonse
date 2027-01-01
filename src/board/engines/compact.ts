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

const MAX_CHATS = 200;

/** What the board knows about one CLI session. It is lost when the board restarts. */
export type Chat = {
  /** The conversation's size now. */
  tokens: number;
  /** Prompt tokens of the main agent's last request, from a CLI that reports them. */
  request?: number | undefined;
  /** Hash of the instructions the conversation holds. Left out when it may not hold any. */
  instructions?: string | undefined;
};

const chats = new Map<string, Chat>();

export const estimate = (text: string): number => Math.ceil(text.length / CHARS_PER_TOKEN);
export const chatOf = (session: string): Chat | undefined => chats.get(session);
export const contextPct = (tokens: number, window: number): number =>
  Math.round((tokens * PERCENT) / window);

/** Records a finished turn under the session to resume next, and keeps the {@link MAX_CHATS} newest. */
export function countTurn(old: string, now_: string, chat: Chat): void {
  chats.delete(old);
  chats.delete(now_);
  if (now_) {
    chats.set(now_, chat);
  }
  const [oldest = ""] = chats.keys();
  if (chats.size > MAX_CHATS) {
    chats.delete(oldest);
  }
}

/** Keeps the chat's size, and makes its next message carry the instructions again. */
export function forgetInstructions(session: string): void {
  const chat = chats.get(session);
  if (chat) {
    chats.set(session, { ...chat, instructions: undefined });
  }
}

export const forgetChat = (session: string): boolean => chats.delete(session);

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
