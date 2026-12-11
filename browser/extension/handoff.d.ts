export type HandoffState = "waiting" | "continued" | "closed";
export type Handoffs = Record<string, { message: string; state: HandoffState; since: number }>;

export const HANDOFF_KEY: string;
export const BADGE_TEXT: string;
export function startHandoff(
  handoffs: Handoffs | undefined,
  tabId: number | string,
  message: string,
  now?: number,
): Handoffs;
export function clickAction(
  handoffs: Handoffs | undefined,
  tabId: number | string,
): { handoffs: Handoffs | undefined; consumed: boolean };
export function tabClosed(
  handoffs: Handoffs | undefined,
  tabId: number | string,
): Handoffs | undefined;
export function handoffStatus(
  handoffs: Handoffs | undefined,
  tabId: number | string,
): HandoffState | "none";
export function endHandoff(handoffs: Handoffs | undefined, tabId: number | string): Handoffs;
export function checkAgentTurn(handoffs: Handoffs | undefined, tabId: number | string): void;
