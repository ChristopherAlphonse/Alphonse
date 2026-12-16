const REQUESTS_PER_TAB_MAX = 500;
export const BODY_CHARS_MAX = 1_000_000;
export const POPUPS_KEY = "popupGrants";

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

  latest(tabId, match) {
    const requests = [...(this.tabs.get(tabId) ?? new Map())].toReversed();
    const hit = requests.find(([, url]) => url.includes(match));
    if (!hit) {
      return null;
    }
    const [requestId, url] = hit;
    return { requestId, url };
  }

  forgetTab(tabId) {
    this.tabs.delete(tabId);
  }
}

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

export function bodyAnswer(url, answer) {
  const text = typeof answer?.body === "string" ? answer.body : "";
  return {
    url,
    base64Encoded: answer?.base64Encoded === true,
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
