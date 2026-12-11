export const ALLOWED_METHODS = new Set([
  "Page.navigate",
  "Page.captureScreenshot",
  "Page.handleJavaScriptDialog",
  "Runtime.evaluate",
  "Input.dispatchMouseEvent",
  "Input.dispatchKeyEvent",
  "Input.insertText",
  "Emulation.setDeviceMetricsOverride",
]);

// The strictest values are the defaults, so a missing or broken setting never loosens a rule.
export const DEFAULT_SETTINGS = Object.freeze({
  allowedSites: [],
  blockedSites: [],
  guardScripts: true,
  blockDownloads: true,
});

// Navigating away must stay possible from a blocked page, and an unanswered dialog freezes the tab.
const SITE_EXEMPT_METHODS = new Set(["Page.navigate", "Page.handleJavaScriptDialog"]);
const SAFE_SCHEMES = new Set(["http:", "https:", "about:", "data:"]);
const SENSITIVE =
  /\b(cookie|cookies|localStorage|sessionStorage|indexedDB|caches|credentials|download|createObjectURL|showSaveFilePicker|showOpenFilePicker|requestStorageAccess|serviceWorker|eval|Function|Reflect|constructor|__proto__|globalThis|getOwnPropertyDescriptors?|getOwnPropertyNames)\b/;
const COMPUTED_GLOBAL = /\b(window|document|self|top|parent|frames|this)\s*\[/;
// An escape outside a string can spell any identifier, e.g. `cookie`.
const IDENTIFIER_ESCAPE = /\\u/;
const STRINGS = /(["'`])(?:\\[\s\S]|(?!\1)[^\\])*\1/g;

const siteList = (value) =>
  Array.isArray(value)
    ? value.map((site) => String(site).trim().toLowerCase().replace(/^\*\./, "")).filter(Boolean)
    : [];

/** Settings from the options page, with every key an administrator set through Chrome policy taking precedence. */
export function resolveSettings(local, managed) {
  const sources = [managed, local].filter((source) => typeof source === "object" && source);
  const pick = (key) => {
    for (const source of sources) {
      if (Object.hasOwn(source, key)) {
        return source[key];
      }
    }
    return DEFAULT_SETTINGS[key];
  };
  const flag = (key) => (typeof pick(key) === "boolean" ? pick(key) : DEFAULT_SETTINGS[key]);
  return {
    allowedSites: siteList(pick("allowedSites")),
    blockedSites: siteList(pick("blockedSites")),
    guardScripts: flag("guardScripts"),
    blockDownloads: flag("blockDownloads"),
  };
}

export const lockedKeys = (managed = {}) =>
  Object.keys(DEFAULT_SETTINGS).filter((key) => Object.hasOwn(managed, key));

export function checkNavigation(url) {
  let scheme;
  try {
    scheme = new URL(url).protocol;
  } catch {
    throw new Error("blocked: not a valid URL");
  }
  if (!SAFE_SCHEMES.has(scheme)) {
    throw new Error(
      `blocked: ${scheme} pages are off limits (local files, browser pages and javascript: are not allowed)`,
    );
  }
}

const covers = (site, host) => host === site || host.endsWith(`.${site}`);

/** A site entry covers its subdomains. With an allow list, pages without a host (data:) are refused too. */
export function checkSite(url, settings) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("blocked: not a valid URL");
  }
  if (parsed.protocol === "about:") {
    return;
  }
  const host = parsed.hostname;
  if (settings.blockedSites.some((site) => covers(site, host))) {
    throw new Error(`blocked: ${host} is on the blocked sites list in the extension's options`);
  }
  if (settings.allowedSites.length && !settings.allowedSites.some((site) => covers(site, host))) {
    throw new Error(
      `blocked: ${host || parsed.protocol} is not on the allowed sites list in the extension's options`,
    );
  }
}

/** Best effort: a determined script can still reach what this names, so it is a speed bump, not a boundary. */
export function checkScript(expression) {
  const code = String(expression).replace(STRINGS, '""');
  const hit = SENSITIVE.exec(code) ?? COMPUTED_GLOBAL.exec(code) ?? IDENTIFIER_ESCAPE.exec(code);
  if (hit) {
    throw new Error(
      `blocked: scripts may not touch "${hit[0].trim()}" (cookies, storage, downloads and similar are off limits)`,
    );
  }
}

/** Throws unless `method` may run on a tab now showing `pageUrl`. */
export function guard(method, params = {}, settings = resolveSettings(), pageUrl = "about:blank") {
  if (!ALLOWED_METHODS.has(method)) {
    throw new Error(
      `blocked: ${method} is not allowed (cookies, storage, downloads, response bodies and similar are off limits)`,
    );
  }
  if (!SITE_EXEMPT_METHODS.has(method)) {
    checkSite(pageUrl, settings);
  }
  if (method === "Page.navigate") {
    checkNavigation(params.url);
    checkSite(params.url, settings);
  }
  if (method === "Runtime.evaluate") {
    if (params.contextId !== undefined || params.uniqueContextId !== undefined) {
      throw new Error("blocked: scripts may only run in the tab's top page, not another frame");
    }
    if (settings.guardScripts) {
      checkScript(params.expression);
    }
  }
}
