import { folderList, hasDotSegment, siteList, splitSite } from "./sites.js";

export const ALLOWED_METHODS = new Set([
  "Page.navigate",
  "Page.captureScreenshot",
  "Page.handleJavaScriptDialog",
  "Runtime.evaluate",
  "Input.dispatchMouseEvent",
  "Input.dispatchKeyEvent",
  "Input.insertText",
  "Emulation.setDeviceMetricsOverride",
  "DOM.setFileInputFiles",
]);

export const DEFAULT_SETTINGS = Object.freeze({
  paused: false,
  allowedSites: [],
  blockedSites: [],
  httpsOnly: false,
  blockNewTabs: false,
  blockInput: false,
  blockScreenshots: false,
  blockCodeSites: true,
  guardScripts: true,
  blockDownloads: true,
  blockLogs: false,
  blockResponseBodies: true,
  blockFrames: true,
  blockPopups: true,
  blockUploads: true,
  uploadFolders: [],
});

export const MAXIMUM_SECURITY = Object.freeze({
  httpsOnly: true,
  blockNewTabs: true,
  blockInput: true,
  blockScreenshots: true,
  blockCodeSites: true,
  guardScripts: true,
  blockDownloads: true,
  blockLogs: true,
  blockResponseBodies: true,
  blockFrames: true,
  blockPopups: true,
  blockUploads: true,
});

// shortcut: a fixed list misses new or self-hosted ones; for a guarantee, use the allowed sites list instead.
export const CODE_EXECUTION_SITES = Object.freeze([
  "replit.com",
  "repl.co",
  "replit.dev",
  "codesandbox.io",
  "csb.app",
  "stackblitz.com",
  "webcontainer.io",
  "codepen.io",
  "cdpn.io",
  "jsfiddle.net",
  "jsbin.com",
  "glitch.com",
  "glitch.me",
  "playcode.io",
  "runkit.com",
  "observablehq.com",
  "onecompiler.com",
  "ideone.com",
  "tio.run",
  "godbolt.org",
  "wandbox.org",
  "onlinegdb.com",
  "jdoodle.com",
  "paiza.io",
  "programiz.com/online-compiler",
  "go.dev/play",
  "play.golang.org",
  "play.rust-lang.org",
  "typescriptlang.org/play",
  "gitpod.io",
  "github.dev",
  "github.com/codespaces",
  "vscode.dev",
  "codeanywhere.com",
  "colab.research.google.com",
  "colab.google",
  "kaggle.com/code",
  "deepnote.com",
  "mybinder.org",
  "shell.cloud.google.com",
  "ssh.cloud.google.com",
  "ide.cloud.google.com",
  "console.aws.amazon.com/cloudshell",
  "shell.azure.com",
]);

const EVALUATE_OPTIONS = new Set(["expression", "awaitPromise", "returnByValue", "silent"]);
const INPUT_METHODS = new Set([
  "Input.dispatchMouseEvent",
  "Input.dispatchKeyEvent",
  "Input.insertText",
]);

const SITE_EXEMPT_METHODS = new Set(["Page.navigate", "Page.handleJavaScriptDialog"]);
const SAFE_SCHEMES = new Set(["http:", "https:", "about:", "data:"]);
const SENSITIVE =
  /\b(cookie|cookies|localStorage|sessionStorage|indexedDB|caches|credentials|clipboard|geolocation|mediaDevices|getUserMedia|getDisplayMedia|download|createObjectURL|showSaveFilePicker|showOpenFilePicker|requestStorageAccess|serviceWorker|eval|Function|Reflect|constructor|__proto__|globalThis|getOwnPropertyDescriptors?|getOwnPropertyNames)\b/;
const COMPUTED_GLOBAL = /\b(window|document|self|top|parent|frames|this)\s*\[/;
const IDENTIFIER_ESCAPE = /\\u/;
const STRINGS = /(["'`])(?:\\[\s\S]|(?!\1)[^\\])*\1/g;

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
  return Object.fromEntries(
    Object.entries(DEFAULT_SETTINGS).map(([key, fallback]) => {
      const value = pick(key);
      if (Array.isArray(fallback)) {
        return [key, (key === "uploadFolders" ? folderList : siteList)(value)];
      }
      return [key, typeof value === "boolean" ? value : fallback];
    }),
  );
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

function covers(site, parsed) {
  const { host, path } = splitSite(site);
  const { hostname, pathname } = parsed;
  const hostMatches = hostname === host || hostname.endsWith(`.${host}`);
  const pathMatches = !path || pathname === path || pathname.startsWith(`${path}/`);
  return hostMatches && pathMatches;
}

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
  if (settings.httpsOnly && parsed.protocol !== "https:") {
    throw new Error(
      `blocked: only https pages are allowed, not ${parsed.protocol} (extension rules)`,
    );
  }
  const host = parsed.hostname;
  const isBlockedCodeSite =
    settings.blockCodeSites && CODE_EXECUTION_SITES.some((site) => covers(site, parsed));
  if (isBlockedCodeSite) {
    throw new Error(
      `blocked: ${host} runs code remotely, and code-execution sites are off in the extension's rules`,
    );
  }
  if (settings.blockedSites.some((site) => covers(site, parsed))) {
    throw new Error(`blocked: ${host} is on the blocked sites list in the extension's options`);
  }
  const isOutsideAllowList =
    settings.allowedSites.length && !settings.allowedSites.some((site) => covers(site, parsed));
  if (isOutsideAllowList) {
    throw new Error(
      `blocked: ${host || parsed.protocol} is not on the allowed sites list in the extension's options`,
    );
  }
}

export function checkScript(expression) {
  const code = String(expression).replace(STRINGS, '""');
  const [touched] =
    SENSITIVE.exec(code) ?? COMPUTED_GLOBAL.exec(code) ?? IDENTIFIER_ESCAPE.exec(code) ?? [];
  if (touched !== undefined) {
    throw new Error(
      `blocked: scripts may not touch "${touched.trim()}" (cookies, storage, downloads and similar are off limits)`,
    );
  }
}

export function checkOp(op, settings) {
  if (settings.paused) {
    throw new Error("blocked: the user paused agent access in the extension's rules");
  }
  if (op === "open" && settings.blockNewTabs) {
    throw new Error(
      "blocked: opening new tabs is off in the extension's rules; ask the user to grant a tab",
    );
  }
  if (op === "body" && settings.blockResponseBodies) {
    throw new Error("blocked: reading response bodies is off in the extension's rules");
  }
  const isFrameOp = op === "frames" || op === "frameEval";
  if (isFrameOp && settings.blockFrames) {
    throw new Error("blocked: working inside frames is off in the extension's rules");
  }
}

export function checkTarget(url, settings) {
  checkNavigation(url);
  checkSite(url, settings);
}

export const popupAllowed = (settings, { openerGranted }) =>
  openerGranted && !settings.paused && !settings.blockPopups && !settings.blockNewTabs;

const UPLOAD_OPTIONS = new Set(["objectId", "files"]);

// shortcut: the folder check reads the path as text and cannot see symlinks; `browse upload` resolves them first,
// so keep upload folders free of links to private files.
const insideFolder = (file, folder) => file.startsWith(`${folder}/`) && !hasDotSegment(file);

export function checkUpload(params, settings) {
  if (settings.blockUploads) {
    throw new Error("blocked: file uploads are off in the extension's rules");
  }
  const extra = Object.keys(params).find((key) => !UPLOAD_OPTIONS.has(key));
  if (extra) {
    throw new Error(`blocked: DOM.setFileInputFiles does not take "${extra}"`);
  }
  const { objectId, files } = params;
  const isWellFormed =
    typeof objectId === "string" &&
    Array.isArray(files) &&
    files.every((file) => typeof file === "string");
  if (!isWellFormed) {
    throw new Error("blocked: an upload needs an objectId and a list of file paths");
  }
  const outside = files.find(
    (file) => !settings.uploadFolders.some((folder) => insideFolder(file, folder)),
  );
  if (outside !== undefined) {
    throw new Error(
      `blocked: ${outside} is not inside an upload folder; add its folder under upload folders in the extension's options`,
    );
  }
}

export function guard(method, params = {}, settings = resolveSettings(), pageUrl = "about:blank") {
  if (!ALLOWED_METHODS.has(method)) {
    throw new Error(
      `blocked: ${method} is not allowed (cookies, storage, downloads, response bodies and similar are off limits)`,
    );
  }
  if (settings.blockInput && INPUT_METHODS.has(method)) {
    throw new Error("blocked: clicks and typing are off in the extension's rules");
  }
  if (settings.blockScreenshots && method === "Page.captureScreenshot") {
    throw new Error("blocked: screenshots are off in the extension's rules");
  }
  if (!SITE_EXEMPT_METHODS.has(method)) {
    checkNavigation(pageUrl);
    checkSite(pageUrl, settings);
  }
  if (method === "Page.navigate") {
    checkNavigation(params.url);
    checkSite(params.url, settings);
  }
  if (method === "DOM.setFileInputFiles") {
    checkUpload(params, settings);
  }
  if (method === "Runtime.evaluate") {
    const targetsAnotherContext =
      params.contextId !== undefined || params.uniqueContextId !== undefined;
    if (targetsAnotherContext) {
      throw new Error("blocked: scripts may only run in the tab's top page, not another frame");
    }
    const extra = Object.keys(params).find((key) => !EVALUATE_OPTIONS.has(key));
    if (extra) {
      throw new Error(`blocked: Runtime.evaluate does not take "${extra}"`);
    }
    if (settings.guardScripts) {
      checkScript(params.expression);
    }
  }
}
