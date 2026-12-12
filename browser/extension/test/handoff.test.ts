import { expect, test } from "bun:test";
import {
  checkAgentTurn,
  clickAction,
  endHandoff,
  handoffStatus,
  startHandoff,
  tabClosed,
} from ".././handoff.js";

test("a handoff waits until the user clicks the toolbar on that tab", () => {
  const waiting = startHandoff({}, 7, "log in", 1);
  expect(handoffStatus(waiting, 7)).toBe("waiting");
  expect(clickAction(waiting, 8).consumed).toBe(false);
  const clicked = clickAction(waiting, 7);
  expect(clicked.consumed).toBe(true);
  expect(handoffStatus(clicked.handoffs, "7")).toBe("continued");
});

test("a click with no waiting handoff is left to the grant toggle", () => {
  expect(clickAction({}, 7)).toEqual({ handoffs: {}, consumed: false });
  const done = clickAction(startHandoff({}, 7, "pay"), 7).handoffs;
  expect(clickAction(done, 7).consumed).toBe(false);
});

test("closing the tab ends the wait as closed", () => {
  const closed = tabClosed(startHandoff({}, 7, "2fa"), 7);
  expect(handoffStatus(closed, 7)).toBe("closed");
  expect(tabClosed({}, 9)).toEqual({});
});

test("the agent may not act in a tab the user has", () => {
  const waiting = startHandoff({}, 7, "log in");
  expect(() => checkAgentTurn(waiting, 7)).toThrow("handed to the user");
  expect(() => checkAgentTurn(waiting, 8)).not.toThrow();
  expect(() => checkAgentTurn(clickAction(waiting, 7).handoffs, 7)).not.toThrow();
});

test("ending a handoff forgets it", () => {
  expect(handoffStatus(endHandoff(startHandoff({}, 7, "x"), 7), 7)).toBe("none");
});
