export type HandoffState = "waiting" | "continued" | "closed" | "ended";
export type Handoff = {
  message?: string;
  state: HandoffState;
  since?: number;
  endedAt?: number;
  untilGone?: string;
  untilUrl?: string;
  seen?: boolean;
  by?: "user" | "page";
  agent?: string;
  card?: string;
};
export type Handoffs = Record<string, Handoff>;
export type PageState = { url?: string | undefined; present?: boolean | undefined };

export const HANDOFF_KEY: string;
export const BADGE_TEXT: string;
export const ICON_GRACE_MS: number;
export function startHandoff(
  handoffs: Handoffs | undefined,
  tabId: number | string,
  message: string,
  now?: number,
  until?: { gone?: string; url?: string },
): Handoffs;
export function waitsForPage(handoffs: Handoffs | undefined, tabId: number | string): boolean;
export function observePage(
  handoffs: Handoffs | undefined,
  tabId: number | string,
  page: PageState,
): { handoffs: Handoffs | undefined; finished: boolean };
export function clickAction(
  handoffs: Handoffs | undefined,
  tabId: number | string,
  now?: number,
): { handoffs: Handoffs | undefined; consumed: boolean };
export function tabClosed(
  handoffs: Handoffs | undefined,
  tabId: number | string,
): Handoffs | undefined;
export function handoffStatus(
  handoffs: Handoffs | undefined,
  tabId: number | string,
): Exclude<HandoffState, "ended"> | "none";
export function handoffEntry(
  handoffs: Handoffs | undefined,
  tabId: number | string,
): Handoff | undefined;
export function endHandoff(
  handoffs: Handoffs | undefined,
  tabId: number | string,
  now?: number,
): Handoffs;
export function checkAgentTurn(handoffs: Handoffs | undefined, tabId: number | string): void;
