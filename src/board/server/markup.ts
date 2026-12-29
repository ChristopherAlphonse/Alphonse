import { own } from "./util.ts";

export const TO_ROOT =
  '<!doctype html><meta http-equiv="refresh" content="0;url=/"><a href="/">Open the board</a>';
export const STALE_META =
  '<span id="meta">restart the board: its code changed since it started</span>';

const GLYPH: Record<string, [string, string]> = {
  alphonse: ["#e8e8e8", '<path d="M5 18V9l5 3V9l5 3V6h4v12z"/>'],
  build: ["#7aa7ff", '<path d="M12 5l7 4-7 4-7-4zM5 13l7 4 7-4"/>'],
  review: ["#6fd7a8", '<circle cx="11" cy="11" r="4.5"/><path d="M14.5 14.5L19 19"/>'],
  prove: ["#e6a8ff", '<path d="M5 12.5l4.5 4.5L19 7.5"/>'],
  security: ["#ff9b8a", '<path d="M12 4l7 3v5c0 4-3 7-7 8-4-1-7-4-7-8V7z"/>'],
};
const BADGE = '<circle cx="19" cy="5" r="4" fill="#f0c36b" stroke="#161616" stroke-width="1.2"/>';

/** The board's tab icon; `dot` adds the badge that says a job is waiting on the user. */
export function favicon(board: string, { dot = false }: { dot?: boolean } = {}): string {
  const [color, glyph] = own(GLYPH, board) ?? GLYPH["alphonse"] ?? ["", ""];
  const stroke = `fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#161616"/><g ${stroke}>${glyph}</g>${dot ? BADGE : ""}</svg>`;
}
