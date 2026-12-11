// Kept in chrome.storage.session, so a handoff outlives the service worker being stopped while the user is busy.
export const HANDOFF_KEY = "handoffs";
export const BADGE_TEXT = "WAIT";

const entry = (handoffs, tabId) => handoffs?.[String(tabId)];

export const startHandoff = (handoffs, tabId, message, now = Date.now()) => ({
  ...handoffs,
  [String(tabId)]: { message: String(message), state: "waiting", since: now },
});

/**
 * A toolbar click on a waiting tab finishes its handoff and does nothing else. Only the user can click the toolbar:
 * no page script can, which is why this, and not a button in the page, is what lets the agent continue.
 */
export function clickAction(handoffs, tabId) {
  const current = entry(handoffs, tabId);
  if (current?.state !== "waiting") {
    return { handoffs, consumed: false };
  }
  return {
    handoffs: { ...handoffs, [String(tabId)]: { ...current, state: "continued" } },
    consumed: true,
  };
}

export function tabClosed(handoffs, tabId) {
  const current = entry(handoffs, tabId);
  return current ? { ...handoffs, [String(tabId)]: { ...current, state: "closed" } } : handoffs;
}

export const handoffStatus = (handoffs, tabId) => entry(handoffs, tabId)?.state ?? "none";

export function endHandoff(handoffs, tabId) {
  const rest = { ...handoffs };
  delete rest[String(tabId)];
  return rest;
}

/** While the user has the tab, the agent may not act in it. */
export function checkAgentTurn(handoffs, tabId) {
  if (handoffStatus(handoffs, tabId) === "waiting") {
    throw new Error(
      `blocked: tab ${tabId} is handed to the user; wait for \`browse handoff\` to return`,
    );
  }
}
