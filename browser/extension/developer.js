// Helpers for the developer switches: response bodies, frames and popups. Background.js wires them to Chrome.

const REQUESTS_PER_TAB_MAX = 500;
// Enough for any JSON API answer; a bigger body is cut, so one response cannot flood the agent's context.
export const BODY_CHARS_MAX = 1_000_000;
export const POPUPS_KEY = "popupGrants";

/** The requests each tab made, newest last, so `body` can name one by part of its URL instead of a DevTools id. */
export class RequestLog {
  constructor(max = REQUESTS_PER_TAB_MAX) {
    this.max = max;
    this.tabs = new Map();
  }

  remember(tabId, requestId, url) {
    const requests = this.tabs.get(tabId) ?? new Map();
    requests.delete(requestId);
    requests.set(requestId, url);
    if (requests.size > this.max) {
      requests.delete(requests.keys().next().value);
    }
    this.tabs.set(tabId, requests);
  }

  /** The newest request in this tab whose URL contains `match`. */
  latest(tabId, match) {
    const requests = [...(this.tabs.get(tabId) ?? new Map())].toReversed();
    const hit = requests.find(([, url]) => url.includes(match));
    return hit ? { requestId: hit[0], url: hit[1] } : null;
  }

  forgetTab(tabId) {
    this.tabs.delete(tabId);
  }
}

/** Every frame in a `Page.getFrameTree` answer, the top page first. */
export function framesOf(tree) {
  const frames = [];
  const walk = (node, depth) => {
    if (node?.frame) {
      frames.push({ id: String(node.frame.id), url: String(node.frame.url ?? ""), depth });
    }
    for (const child of node?.childFrames ?? []) {
      walk(child, depth + 1);
    }
  };
  walk(tree?.frameTree, 0);
  return frames;
}

/** Cuts a body to the size limit and says so, so the agent knows it saw only part. */
export function bodyAnswer(url, { body = "", base64Encoded = false } = {}) {
  // Values come from Chrome's answer, so they are coerced rather than trusted to be the documented types.
  const text = `${body}`;
  return {
    url,
    base64Encoded: base64Encoded === true,
    truncated: text.length > BODY_CHARS_MAX,
    body: text.slice(0, BODY_CHARS_MAX),
  };
}

const grantsOf = (grants) => (grants && typeof grants === "object" ? grants : {});

export const grantPopup = (grants, tabId, openerTabId) => ({
  ...grantsOf(grants),
  [tabId]: openerTabId,
});

export const isPopupGranted = (grants, tabId) => Object.hasOwn(grantsOf(grants), String(tabId));

export function forgetPopup(grants, tabId) {
  const { [tabId]: _gone, ...rest } = grantsOf(grants);
  return rest;
}
