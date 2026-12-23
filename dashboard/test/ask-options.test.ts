import { expect, test } from "bun:test";
import {
  bubblesFromTurns,
  compactChoices,
  compactText,
  effortBarCount,
  keptModel,
  menuDefaults,
  menuLabel,
  questionHeading,
} from "@/ask/options.ts";

const turn = { board: "feature", job: "", question: "", answer: "", error: "" };

test("restored turns name the act bot, leave errors unnamed and skip missing answers", () => {
  const bubbles = bubblesFromTurns([
    { ...turn, question: "do it", answer: "done", mode: "act" },
    { ...turn, question: "explain", answer: "because" },
    { ...turn, question: "break", answer: "ignored", error: "crashed", mode: "act" },
    { ...turn, question: "pending" },
  ]);
  expect(bubbles).toEqual([
    { kind: "me", text: "do it", name: "You" },
    { kind: "bot", text: "done", name: "Alphonse Bot" },
    { kind: "me", text: "explain", name: "You" },
    { kind: "bot", text: "because", name: "Agent" },
    { kind: "me", text: "break", name: "You" },
    { kind: "err", text: "crashed", name: "" },
    { kind: "me", text: "pending", name: "You" },
  ]);
});

test("the heading after a reload shows the last question's board and first line", () => {
  expect(questionHeading("Feature", "first\nsecond")).toBe("Feature: first");
  expect(questionHeading("", "orphan\nline")).toBe("orphan");
});

test("claude and kiro show their cheap act defaults; other engines show the menu name", () => {
  expect(menuDefaults("model", "claude")).toEqual({
    placeholder: "haiku",
    defaultLabel: "Default (haiku)",
  });
  expect(menuDefaults("model", "kiro")).toEqual({
    placeholder: "claude-haiku-5.5",
    defaultLabel: "Default (claude-haiku-5.5)",
  });
  expect(menuDefaults("effort", "claude")).toEqual({
    placeholder: "Low",
    defaultLabel: "Default (Low)",
  });
  expect(menuDefaults("effort", "other")).toEqual({
    placeholder: "effort",
    defaultLabel: "Default",
  });
  expect(menuLabel([{ value: "opus", label: "opus" }], "opus", "haiku")).toBe("opus");
  expect(menuLabel([{ value: "opus", label: "opus" }], "", "haiku")).toBe("haiku");
});

test("effort bars count the effective effort and cap at the icon's bars", () => {
  expect(effortBarCount("", "claude", 4)).toBe(1);
  expect(effortBarCount("", "kiro", 4)).toBe(1);
  expect(effortBarCount("", "other", 4)).toBe(0);
  expect(effortBarCount("high", "kiro", 4)).toBe(3);
  expect(effortBarCount("max", "kiro", 4)).toBe(4);
});

test("a picked model survives an engine change only when the engine offers it", () => {
  expect(keptModel("opus", ["opus", "haiku"])).toBe("opus");
  expect(keptModel("opus", ["auto"])).toBe("");
});

test("the compaction button says its threshold only when on, in a short label", () => {
  expect(compactText({ autoCompact: true, compactAt: 60 }).label).toBe("Compact 60%");
  expect(compactText({ autoCompact: false, compactAt: 60 }).label).toBe("Compact off");
});

test("the compaction menu offers off and the four thresholds, marking the one in use", () => {
  expect(compactChoices({ autoCompact: true, compactAt: 40 })).toEqual([
    { value: "off", label: "Off", on: false },
    { value: "30", label: "30%", on: false },
    { value: "40", label: "40%", on: true },
    { value: "50", label: "50%", on: false },
    { value: "60", label: "60%", on: false },
  ]);
  expect(compactChoices({ autoCompact: false, compactAt: 40 }).filter((c) => c.on)).toEqual([
    { value: "off", label: "Off", on: true },
  ]);
});
