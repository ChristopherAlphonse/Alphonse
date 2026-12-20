import { expect, test } from "bun:test";
import {
  ICON_GRACE_MS,
  checkAgentTurn,
  clickAction,
  endHandoff,
  handoffStatus,
  observePage,
  startHandoff,
  tabClosed,
  waitsForPage,
} from ".././handoff.js";

const LOGIN = { gone: 'input[type="password"]' };
const NOW = 1000;

test("a handoff waits until the user clicks the toolbar on that tab", () => {
  const waiting = startHandoff({}, 7, "log in", 1);
  expect(handoffStatus(waiting, 7)).toBe("waiting");
  expect(clickAction(waiting, 8).consumed).toBe(false);
  const clicked = clickAction(waiting, 7);
  expect(clicked.consumed).toBe(true);
  expect(handoffStatus(clicked.handoffs, "7")).toBe("continued");
});

test("a click with nothing waiting or just finished is left to the grant toggle", () => {
  expect(clickAction({}, 7)).toEqual({ handoffs: {}, consumed: false });
  const ended = endHandoff(startHandoff({}, 7, "pay"), 7, NOW);
  expect(clickAction(ended, 7, NOW + ICON_GRACE_MS + 1).consumed).toBe(false);
});

test("a late click right after the handoff ended does not take the tab from the agent", () => {
  const finished = clickAction(startHandoff({}, 7, "pay"), 7).handoffs;
  const again = clickAction(finished, 7);
  expect(again).toEqual({ handoffs: finished, consumed: true });
  const ended = endHandoff(finished, 7, NOW);
  expect(clickAction(ended, 7, NOW + 1)).toEqual({ handoffs: ended, consumed: true });
});

test("closing the tab ends the wait as closed, and forgets an ended one", () => {
  const closed = tabClosed(startHandoff({}, 7, "2fa"), 7);
  expect(handoffStatus(closed, 7)).toBe("closed");
  expect(tabClosed({}, 9)).toEqual({});
  expect(tabClosed(endHandoff(startHandoff({}, 7, "x"), 7), 7)).toEqual({});
});

test("the agent may not act in a tab the user has, and is told how to wait", () => {
  const waiting = startHandoff({}, 7, "log in");
  expect(() => checkAgentTurn(waiting, 7)).toThrow("browse handoff-wait 7");
  expect(() => checkAgentTurn(waiting, 8)).not.toThrow();
  expect(() => checkAgentTurn(clickAction(waiting, 7).handoffs, 7)).not.toThrow();
});

test("ending a handoff reports none", () => {
  expect(handoffStatus(endHandoff(startHandoff({}, 7, "x"), 7), 7)).toBe("none");
  expect(endHandoff({}, 7)).toEqual({});
});

test("only a handoff with a condition watches the page", () => {
  expect(waitsForPage(startHandoff({}, 7, "x"), 7)).toBe(false);
  expect(waitsForPage(startHandoff({}, 7, "x", NOW, LOGIN), 7)).toBe(true);
  expect(waitsForPage(startHandoff({}, 7, "x", NOW, { url: "/home" }), 7)).toBe(true);
});

test("a login finishes once the password field has shown and then gone", () => {
  let handoffs = startHandoff({}, 7, "log in", NOW, LOGIN);
  const step = (page: { present?: boolean } = {}) => {
    const seen = observePage(handoffs, 7, { url: "https://a.test/", ...page });
    handoffs = seen.handoffs ?? {};
    return seen.finished;
  };
  const fieldGone = { present: false };
  const fieldShown = { present: true };
  expect(step(fieldGone)).toBe(false);
  expect(step()).toBe(false);
  expect(step(fieldShown)).toBe(false);
  expect(step()).toBe(false);
  expect(handoffStatus(handoffs, 7)).toBe("waiting");
  expect(step(fieldGone)).toBe(true);
  expect(handoffStatus(handoffs, 7)).toBe("continued");
});

test("a handoff can finish when the URL reaches a page", () => {
  const handoffs = startHandoff({}, 7, "log in", NOW, { url: "/dashboard" });
  expect(observePage(handoffs, 7, { url: "https://a.test/login" }).finished).toBe(false);
  const reached = observePage(handoffs, 7, { url: "https://a.test/dashboard?x=1" });
  expect(reached.finished).toBe(true);
  expect(handoffStatus(reached.handoffs, 7)).toBe("continued");
});

test("watching the page never revives a handoff that is not waiting", () => {
  const clicked = clickAction(startHandoff({}, 7, "x", NOW, LOGIN), 7).handoffs;
  expect(observePage(clicked, 7, { url: "", present: false })).toEqual({
    handoffs: clicked,
    finished: false,
  });
});
