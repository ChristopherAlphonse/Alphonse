import { describe, expect, test } from "bun:test";
// @ts-expect-error plain JS module shared with the extension
import { guard } from "./policy.js";

const blocked =
  (method: string, params: object = {}) =>
  () =>
    guard(method, params);

describe("method allowlist", () => {
  test("lets the browser commands through", () => {
    for (const m of [
      "Page.navigate",
      "Page.captureScreenshot",
      "Input.dispatchMouseEvent",
      "Input.insertText",
    ]) {
      expect(() => guard(m, { url: "https://example.test", expression: "1" })).not.toThrow();
    }
  });
  test("refuses cookies, storage, downloads, bodies, uploads and browser-level calls", () => {
    for (const m of [
      "Network.getCookies",
      "Network.getAllCookies",
      "Network.setCookie",
      "Storage.getCookies",
      "DOMStorage.getDOMStorageItems",
      "IndexedDB.requestData",
      "Browser.setDownloadBehavior",
      "Page.setDownloadBehavior",
      "Network.getResponseBody",
      "DOM.setFileInputFiles",
      "Fetch.enable",
      "Target.createTarget",
      "Page.printToPDF",
    ]) {
      expect(blocked(m)).toThrow(/blocked/);
    }
  });
});

describe("navigation", () => {
  test("allows web and data pages", () => {
    for (const url of [
      "https://example.test/a",
      "http://example.test",
      "about:blank",
      "data:text/html,hi",
    ]) {
      expect(() => guard("Page.navigate", { url })).not.toThrow();
    }
  });
  test("refuses local files, browser pages and javascript:", () => {
    for (const url of [
      "file:///etc/passwd",
      "chrome://settings",
      "chrome-extension://abc/x.html",
      "javascript:alert(1)",
      "view-source:https://a.test",
      "nonsense",
    ]) {
      expect(blocked("Page.navigate", { url })).toThrow(/blocked/);
    }
  });
});

describe("page scripts", () => {
  test("allows ordinary reads and the words inside strings", () => {
    for (const expression of [
      "document.title",
      "document.querySelector(\"a[href*='cookie']\").click()",
      'document.body.innerText.includes("Manage cookies")',
      "[...document.querySelectorAll('a')].map((e) => e.href).join(',')",
    ]) {
      expect(() => guard("Runtime.evaluate", { expression })).not.toThrow();
    }
  });
  test("refuses cookies, storage, downloads and the usual ways around them", () => {
    for (const expression of [
      "document.cookie",
      "localStorage.getItem('k')",
      "window.sessionStorage",
      "indexedDB.open('x')",
      "a.download = 'f'; a.click()",
      "URL.createObjectURL(b)",
      "window['doc' + 'ument'].cookie",
      "document['cookie']",
      "Reflect.get(document, 'x')",
      "eval('1')",
      "new Function('return 1')()",
    ]) {
      expect(blocked("Runtime.evaluate", { expression })).toThrow(/blocked/);
    }
  });
});
