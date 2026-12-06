// What an agent may ask this extension to do. Enforced here, in the extension, because the agent can edit every other file.
// Strong guarantees are the method allowlist and the navigation check. The script check is a best-effort filter.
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

const SAFE_SCHEMES = new Set(["http:", "https:", "about:", "data:"]);
const SENSITIVE =
  /\b(cookie|cookies|localStorage|sessionStorage|indexedDB|caches|credentials|download|createObjectURL|showSaveFilePicker|showOpenFilePicker|requestStorageAccess|serviceWorker|eval|Function|Reflect|constructor|__proto__|globalThis|getOwnPropertyDescriptors?|getOwnPropertyNames)\b/;
const COMPUTED_GLOBAL = /\b(window|document|self|top|parent|frames|this)\s*\[/;
const STRINGS = /(["'`])(?:\\[\s\S]|(?!\1)[^\\])*\1/g;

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

export function checkScript(expression) {
  const code = String(expression).replace(STRINGS, '""');
  const hit = SENSITIVE.exec(code) ?? COMPUTED_GLOBAL.exec(code);
  if (hit) {
    throw new Error(
      `blocked: scripts may not touch "${hit[0].trim()}" (cookies, storage, downloads and similar are off limits)`,
    );
  }
}

export function guard(method, params = {}) {
  if (!ALLOWED_METHODS.has(method)) {
    throw new Error(
      `blocked: ${method} is not allowed (cookies, storage, downloads, response bodies and similar are off limits)`,
    );
  }
  if (method === "Page.navigate") {
    checkNavigation(params.url);
  }
  if (method === "Runtime.evaluate") {
    checkScript(params.expression);
  }
}
