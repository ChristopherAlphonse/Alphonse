import { expect, test } from "bun:test";
import { EventStore, Tracker } from "../bridge/events.ts";

test("a response line carries the method and URL of its request", () => {
  const tracker = new Tracker();
  tracker.react("Network.requestWillBeSent", {
    requestId: "1",
    request: { method: "GET", url: "https://a.test/" },
  });
  const { line } = tracker.react("Network.responseReceived", {
    requestId: "1",
    response: { status: 200 },
  });
  expect(line).toEqual({ kind: "net", text: "GET 200 https://a.test/" });
});

test("a response with no known request gives no line", () => {
  expect(new Tracker().react("Network.responseReceived", { requestId: "9" })).toEqual({});
});

test("alerts are accepted, confirms are dismissed", () => {
  const tracker = new Tracker();
  expect(tracker.react("Page.javascriptDialogOpening", { type: "alert" }).dialogAnswer).toBe(true);
  expect(tracker.react("Page.javascriptDialogOpening", { type: "confirm" }).dialogAnswer).toBe(
    false,
  );
});

test("query keeps one tab, the asked kinds, and the regex matches", () => {
  const store = new EventStore();
  store.add("1", { kind: "console", text: "[log] hello" });
  store.add("1", { kind: "net", text: "GET 200 /x" });
  store.add("2", { kind: "console", text: "[log] other tab" });
  expect(store.query("1", ["console"])).toBe("[log] hello");
  expect(store.query("1", ["console", "net"], "GET")).toBe("GET 200 /x");
});
