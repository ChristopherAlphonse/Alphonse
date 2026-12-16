export const HANDOFF_KEY = "handoffs";
export const BADGE_TEXT = "WAIT";
export const ICON_GRACE_MS = 15_000;

const entry = (handoffs, tabId) => handoffs?.[String(tabId)];
const put = (handoffs, tabId, value) => ({ ...handoffs, [String(tabId)]: value });

export const startHandoff = (handoffs, tabId, message, now = Date.now(), until = {}) =>
  put(handoffs, tabId, {
    message: String(message),
    state: "waiting",
    since: now,
    ...(until.gone ? { untilGone: String(until.gone), seen: false } : {}),
    ...(until.url ? { untilUrl: String(until.url) } : {}),
  });

export const waitsForPage = (handoffs, tabId) => {
  const current = entry(handoffs, tabId);
  return current?.state === "waiting" && Boolean(current.untilGone || current.untilUrl);
};

export function observePage(handoffs, tabId, { url, present }) {
  const current = entry(handoffs, tabId);
  if (current?.state !== "waiting") {
    return { handoffs, finished: false };
  }
  const urlReached = Boolean(current.untilUrl) && String(url ?? "").includes(current.untilUrl);
  const seen = Boolean(current.seen) || present === true;
  const goneAfterSeen = Boolean(current.untilGone) && seen && present === false;
  const finished = urlReached || goneAfterSeen;
  const next = finished
    ? { ...current, seen, state: "continued", by: "page" }
    : { ...current, ...(current.untilGone ? { seen } : {}) };
  return { handoffs: put(handoffs, tabId, next), finished };
}

export function clickAction(handoffs, tabId, now = Date.now()) {
  const current = entry(handoffs, tabId);
  if (current?.state === "waiting") {
    return {
      handoffs: put(handoffs, tabId, { ...current, state: "continued", by: "user" }),
      consumed: true,
    };
  }
  const justFinished =
    current?.state === "continued" ||
    (current?.state === "ended" && now - current.endedAt < ICON_GRACE_MS);
  return { handoffs, consumed: justFinished };
}

function endHandoffFully(handoffs, tabId) {
  const rest = { ...handoffs };
  delete rest[String(tabId)];
  return rest;
}

export function tabClosed(handoffs, tabId) {
  const current = entry(handoffs, tabId);
  if (!current) {
    return handoffs;
  }
  if (current.state === "ended") {
    return endHandoffFully(handoffs, tabId);
  }
  return put(handoffs, tabId, { ...current, state: "closed" });
}

export function handoffStatus(handoffs, tabId) {
  const state = entry(handoffs, tabId)?.state;
  const isOver = state === undefined || state === "ended";
  return isOver ? "none" : state;
}

export const handoffEntry = (handoffs, tabId) => entry(handoffs, tabId);

export const endHandoff = (handoffs, tabId, now = Date.now()) =>
  entry(handoffs, tabId)
    ? put(handoffs, tabId, { state: "ended", endedAt: now })
    : (handoffs ?? {});

export function checkAgentTurn(handoffs, tabId) {
  if (handoffStatus(handoffs, tabId) === "waiting") {
    throw new Error(
      `blocked: tab ${tabId} is with the user; run \`browse handoff-wait ${tabId}\` to wait until they finish`,
    );
  }
}
