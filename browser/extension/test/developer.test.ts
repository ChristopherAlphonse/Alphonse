import { describe, expect, test } from "bun:test";
import {
  BODY_CHARS_MAX,
  RequestLog,
  bodyAnswer,
  forgetPopup,
  framesOf,
  grantPopup,
  isPopupGranted,
  // @ts-expect-error plain JS module shared with the extension
} from ".././developer.js";
import {
  DEFAULT_SETTINGS,
  MAXIMUM_SECURITY,
  checkOp,
  checkTarget,
  guard,
  popupAllowed,
  resolveSettings,
  // @ts-expect-error plain JS module shared with the extension
} from ".././policy.js";
// @ts-expect-error plain JS module shared with the extension
import { parseCommand } from ".././schema.js";

const open = (changes: object) => resolveSettings(changes, {});

describe("the developer switches default to blocked", () => {
  test("all three are on by default and in maximum security", () => {
    for (const key of ["blockResponseBodies", "blockFrames", "blockPopups"]) {
      expect(DEFAULT_SETTINGS[key]).toBe(true);
      expect(MAXIMUM_SECURITY[key]).toBe(true);
    }
  });
  test("a broken stored value falls back to blocked", () => {
    const broken = open({ blockResponseBodies: "no", blockFrames: 0, blockPopups: null });
    expect(broken).toMatchObject({
      blockResponseBodies: true,
      blockFrames: true,
      blockPopups: true,
    });
  });
  test("policy from an administrator beats the panel", () => {
    const settings = resolveSettings({ blockFrames: false }, { blockFrames: true });
    expect(settings.blockFrames).toBe(true);
  });
});

describe("operations", () => {
  test("body, frames and frameEval are refused while their switch is on", () => {
    expect(() => checkOp("body", resolveSettings())).toThrow(/response bodies/);
    expect(() => checkOp("frames", resolveSettings())).toThrow(/frames/);
    expect(() => checkOp("frameEval", resolveSettings())).toThrow(/frames/);
  });
  test("each switch opens only its own operation", () => {
    expect(() => checkOp("body", open({ blockResponseBodies: false }))).not.toThrow();
    expect(() => checkOp("frames", open({ blockResponseBodies: false }))).toThrow(/frames/);
    expect(() => checkOp("frameEval", open({ blockFrames: false }))).not.toThrow();
    expect(() => checkOp("body", open({ blockFrames: false }))).toThrow(/response bodies/);
  });
  test("pause stops them even when their switch is off", () => {
    const paused = open({ paused: true, blockResponseBodies: false, blockFrames: false });
    expect(() => checkOp("body", paused)).toThrow(/paused/);
    expect(() => checkOp("frameEval", paused)).toThrow(/paused/);
  });
});

describe("a response's or frame's own site", () => {
  const settings = open({ allowedSites: ["example.com"], blockedSites: ["bad.example.com"] });
  test("must pass the site rules, not just the page", () => {
    expect(() => checkTarget("https://api.example.com/orders", settings)).not.toThrow();
    expect(() => checkTarget("https://bad.example.com/x", settings)).toThrow(/blocked sites/);
    expect(() => checkTarget("https://cdn.other.test/x", settings)).toThrow(/allowed sites/);
  });
  test("must not be a code-execution site, a browser page or a local file", () => {
    for (const url of ["https://replit.com/x", "chrome://settings", "file:///etc/passwd"]) {
      expect(() => checkTarget(url, resolveSettings())).toThrow(/blocked/);
    }
  });
  test("follows HTTPS only", () => {
    expect(() => checkTarget("http://example.com", MAXIMUM_SECURITY)).toThrow(/https/);
  });
});

describe("popups", () => {
  test("need popups and new tabs both allowed, an agent-held opener and no pause", () => {
    const allowed = open({ blockPopups: false, blockNewTabs: false });
    const granted = { openerGranted: true };
    expect(popupAllowed(allowed, granted)).toBe(true);
    expect(popupAllowed(allowed, { openerGranted: false })).toBe(false);
    expect(popupAllowed(open({ blockPopups: false, blockNewTabs: true }), granted)).toBe(false);
    expect(popupAllowed(open({ blockPopups: true, blockNewTabs: false }), granted)).toBe(false);
    expect(
      popupAllowed(open({ blockPopups: false, blockNewTabs: false, paused: true }), granted),
    ).toBe(false);
    expect(popupAllowed(resolveSettings(), granted)).toBe(false);
  });
  test("grants are remembered per tab, forgotten on close, and survive junk storage", () => {
    let grants = grantPopup(undefined, 6, 5);
    expect(isPopupGranted(grants, 6)).toBe(true);
    expect(isPopupGranted(grants, 7)).toBe(false);
    grants = forgetPopup(grants, 6);
    expect(isPopupGranted(grants, 6)).toBe(false);
    for (const junk of [null, "x", 5, undefined]) {
      expect(isPopupGranted(junk, 6)).toBe(false);
      expect(forgetPopup(junk, 6)).toEqual({});
    }
  });
});

describe("script options", () => {
  const evaluate = (params: object) => () =>
    guard("Runtime.evaluate", { expression: "1", ...params });
  test("only the options the CLI sends are accepted", () => {
    expect(evaluate({ awaitPromise: true, returnByValue: true })).not.toThrow();
    for (const extra of ["includeCommandLineAPI", "replMode", "allowUnsafeEvalBlockedByCSP"]) {
      expect(evaluate({ [extra]: true })).toThrow(/does not take/);
    }
  });
  test("a context from another frame is still refused", () => {
    expect(evaluate({ contextId: 3 })).toThrow(/top page/);
    expect(evaluate({ uniqueContextId: "x" })).toThrow(/top page/);
  });
});

describe("request log", () => {
  test("finds the newest request by part of its URL, per tab", () => {
    const log = new RequestLog();
    log.remember(1, "a", "https://x.test/api/orders?page=1");
    log.remember(1, "b", "https://x.test/api/orders?page=2");
    log.remember(2, "c", "https://y.test/api/orders");
    expect(log.latest(1, "/api/orders")).toEqual({
      requestId: "b",
      url: "https://x.test/api/orders?page=2",
    });
    expect(log.latest(1, "nothing")).toBeNull();
    expect(log.latest(3, "/api")).toBeNull();
  });
  test("keeps only the newest requests, and forgets a closed tab", () => {
    const log = new RequestLog(3);
    for (const id of ["a", "b", "c", "d"]) {
      log.remember(1, id, `https://x.test/${id}`);
    }
    expect(log.latest(1, "/a")).toBeNull();
    expect(log.latest(1, "/d")?.requestId).toBe("d");
    log.forgetTab(1);
    expect(log.latest(1, "/d")).toBeNull();
  });
});

describe("frames and bodies", () => {
  test("lists every frame with its depth, top page first", () => {
    const tree = {
      frameTree: {
        frame: { id: "T", url: "https://a.test/" },
        childFrames: [
          { frame: { id: "C1", url: "https://b.test/" }, childFrames: [{ frame: { id: "G" } }] },
        ],
      },
    };
    expect(framesOf(tree)).toEqual([
      { id: "T", url: "https://a.test/", depth: 0 },
      { id: "C1", url: "https://b.test/", depth: 1 },
      { id: "G", url: "", depth: 2 },
    ]);
    expect(framesOf(null)).toEqual([]);
  });
  test("cuts a long body and says so", () => {
    const long = bodyAnswer("https://a.test", { body: "x".repeat(BODY_CHARS_MAX + 10) });
    expect(long.truncated).toBe(true);
    expect(long.body).toHaveLength(BODY_CHARS_MAX);
    expect(bodyAnswer("https://a.test", { body: "ok" })).toMatchObject({
      truncated: false,
      body: "ok",
    });
  });
  test("treats a malformed Chrome answer as an empty body", () => {
    for (const answer of [null, undefined, {}, { body: { not: "text" } }, { body: 5 }]) {
      expect(bodyAnswer("https://a.test", answer).body).toBe("");
    }
    expect(bodyAnswer("https://a.test", { body: "x", base64Encoded: "yes" }).base64Encoded).toBe(
      false,
    );
  });
});

describe("schema for the new commands", () => {
  test("accepts exactly what the CLI sends", () => {
    for (const message of [
      { id: 1, op: "body", tab: "5", match: "/api/orders" },
      { id: 2, op: "frames", tab: "5" },
      { id: 3, op: "frameEval", tab: "5", frame: "ABC123.def-4", expression: "document.title" },
    ]) {
      expect(parseCommand(message)).toMatchObject(message);
    }
  });
  test("refuses missing, extra and malformed fields", () => {
    for (const message of [
      { id: 1, op: "body", tab: "5" },
      { id: 1, op: "body", tab: "5", match: "" },
      { id: 1, op: "body", tab: "5", match: "x".repeat(501) },
      { id: 1, op: "body", tab: "5", match: 7 },
      { id: 1, op: "body", tab: "5", match: "a", requestId: "1" },
      { id: 1, op: "frames" },
      { id: 1, op: "frames", tab: "5", frame: "A" },
      { id: 1, op: "frameEval", tab: "5", expression: "1" },
      { id: 1, op: "frameEval", tab: "5", frame: "A", expression: "" },
      { id: 1, op: "frameEval", tab: "5", frame: "A B", expression: "1" },
      { id: 1, op: "frameEval", tab: "5", frame: "../x", expression: "1" },
      { id: 1, op: "frameEval", tab: "5", frame: "A", expression: "x".repeat(100_001) },
      { id: 1, op: "frameEval", tab: "5", frame: "A", expression: "1", contextId: 3 },
    ]) {
      expect(() => parseCommand(message)).toThrow(/^refused:/);
    }
  });
});
