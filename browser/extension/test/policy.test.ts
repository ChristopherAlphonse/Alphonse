import { describe, expect, test } from "bun:test";
import {
  DEFAULT_SETTINGS,
  MAXIMUM_SECURITY,
  checkOp,
  guard,
  lockedKeys,
  resolveSettings,
  // @ts-expect-error plain JS module shared with the extension
} from ".././policy.js";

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
      "navigator.clipboard.readText()",
      "navigator.geolocation.getCurrentPosition(f)",
      "navigator.mediaDevices.getUserMedia({ video: true })",
      "a.download = 'f'; a.click()",
      "URL.createObjectURL(b)",
      "window['doc' + 'ument'].cookie",
      "document['cookie']",
      "Reflect.get(document, 'x')",
      "eval('1')",
      "new Function('return 1')()",
      "document.cook\u0069e",
    ]) {
      expect(blocked("Runtime.evaluate", { expression })).toThrow(/blocked/);
    }
  });
  test("refuses scripts aimed at another frame, whose origin the tab URL does not cover", () => {
    for (const params of [
      { expression: "1", contextId: 2 },
      { expression: "1", uniqueContextId: "frame" },
    ]) {
      expect(blocked("Runtime.evaluate", params)).toThrow(/top page/);
    }
  });
});

describe("settings", () => {
  test("default to the strictest values and ignore broken ones", () => {
    expect(resolveSettings()).toEqual({ ...DEFAULT_SETTINGS });
    expect(resolveSettings({ guardScripts: "no", allowedSites: "x.test" }, {})).toEqual({
      ...DEFAULT_SETTINGS,
    });
  });
  test("let administrator policy win over the options page and lock it", () => {
    const managed = { guardScripts: true, blockedSites: ["*.Mail.test"] };
    const settings = resolveSettings({ guardScripts: false, blockDownloads: false }, managed);
    expect(settings).toMatchObject({
      guardScripts: true,
      blockDownloads: false,
      blockedSites: ["mail.test"],
    });
    expect(lockedKeys(managed)).toEqual(["blockedSites", "guardScripts"]);
  });
  test("turning off the script guard lets such scripts through", () => {
    const relaxed = resolveSettings({ guardScripts: false }, {});
    expect(() =>
      guard("Runtime.evaluate", { expression: "document.cookie" }, relaxed),
    ).not.toThrow();
  });
});

describe("site rules", () => {
  const settings = resolveSettings({
    allowedSites: ["example.test"],
    blockedSites: ["admin.example.test"],
  });
  const onPage =
    (method: string, pageUrl: string, params: object = { expression: "1" }) =>
    () =>
      guard(method, params, settings, pageUrl);

  test("allow listed sites and their subdomains", () => {
    expect(onPage("Runtime.evaluate", "https://example.test/a")).not.toThrow();
    expect(onPage("Runtime.evaluate", "https://www.example.test/a")).not.toThrow();
    expect(onPage("Runtime.evaluate", "about:blank")).not.toThrow();
  });
  test("refuse blocked and unlisted sites, including look-alikes and data pages", () => {
    for (const url of [
      "https://admin.example.test",
      "https://other.test",
      "https://notexample.test",
      "data:text/html,hi",
    ]) {
      expect(onPage("Runtime.evaluate", url)).toThrow(/blocked/);
      expect(onPage("Page.navigate", "about:blank", { url })).toThrow(/blocked/);
    }
  });
  test("still let the agent leave a blocked page or answer its dialog", () => {
    expect(
      onPage("Page.navigate", "https://other.test", { url: "https://example.test" }),
    ).not.toThrow();
    expect(onPage("Page.handleJavaScriptDialog", "https://other.test", {})).not.toThrow();
  });
});

describe("enterprise rules", () => {
  const strict = resolveSettings({ ...MAXIMUM_SECURITY }, {});
  const onPage =
    (method: string, pageUrl: string, params: object = { expression: "1" }) =>
    () =>
      guard(method, params, strict, pageUrl);

  test("pause refuses every operation, and new tabs can be turned off", () => {
    expect(() => checkOp("tabs", resolveSettings({ paused: true }, {}))).toThrow(/paused/);
    expect(() => checkOp("open", strict)).toThrow(/new tabs/);
    expect(() => checkOp("cdp", strict)).not.toThrow();
  });
  test("maximum security refuses input, screenshots and non-https pages", () => {
    expect(onPage("Input.insertText", "https://a.test", { text: "x" })).toThrow(/typing/);
    expect(onPage("Page.captureScreenshot", "https://a.test")).toThrow(/screenshots/);
    expect(onPage("Runtime.evaluate", "http://a.test")).toThrow(/https/);
    expect(onPage("Page.navigate", "about:blank", { url: "data:text/html,x" })).toThrow(/https/);
    expect(onPage("Runtime.evaluate", "https://a.test")).not.toThrow();
  });
  test("refuses commands on browser pages even when they are in the Agent group", () => {
    for (const url of ["chrome://extensions/", "file:///C:/secrets.txt"]) {
      expect(() => guard("Runtime.evaluate", { expression: "1" }, resolveSettings(), url)).toThrow(
        /blocked/,
      );
    }
  });
  test("code-execution sites are refused by default, including paths inside larger consoles", () => {
    for (const url of [
      "https://replit.com/@me/app",
      "https://abc.csb.app",
      "https://colab.research.google.com/drive/1",
      "https://us-east-1.console.aws.amazon.com/cloudshell/home",
      "https://github.com/codespaces",
    ]) {
      expect(() => guard("Page.navigate", { url })).toThrow(/runs code remotely/);
    }
    for (const url of [
      "https://console.aws.amazon.com/ec2/home",
      "https://github.com/codespacesx",
      "https://notreplit.com",
    ]) {
      expect(() => guard("Page.navigate", { url })).not.toThrow();
    }
    const relaxed = resolveSettings({ blockCodeSites: false }, {});
    expect(() => guard("Page.navigate", { url: "https://replit.com" }, relaxed)).not.toThrow();
  });
  test("site entries accept a pasted URL and a case-sensitive path", () => {
    const settings = resolveSettings({ blockedSites: ["https://Example.test/Admin/"] }, {});
    const at = (url: string) => () => guard("Page.navigate", { url }, settings);
    expect(at("https://example.test/Admin/users")).toThrow(/blocked sites/);
    expect(at("https://example.test/admin/users")).not.toThrow();
    expect(at("https://example.test/Administrator")).not.toThrow();
    expect(at("https://example.test/")).not.toThrow();
  });
  test("the preset turns on every restriction but pause", () => {
    expect(strict).toMatchObject({ ...MAXIMUM_SECURITY, paused: false });
  });
});
