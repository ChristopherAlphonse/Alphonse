import { expect, test } from "bun:test";
import {
  bubblesFromTurns,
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

test("kiro shows its cheap act defaults; an unknown engine shows the menu name", () => {
  expect(menuDefaults("model", "kiro")).toEqual({
    placeholder: "claude-haiku-5.5",
    defaultLabel: "Default (claude-haiku-5.5)",
  });
  expect(menuDefaults("effort", "other")).toEqual({
    placeholder: "effort",
    defaultLabel: "Default",
  });
  const opus = [{ value: "claude-opus-5.5", label: "claude-opus-5.5" }];
  expect(menuLabel(opus, "claude-opus-5.5", "claude-haiku-5.5")).toBe("claude-opus-5.5");
  expect(menuLabel(opus, "", "claude-haiku-5.5")).toBe("claude-haiku-5.5");
});

test("effort bars count the effective effort and cap at the icon's bars", () => {
  expect(effortBarCount("", "kiro", 4)).toBe(1);
  expect(effortBarCount("", "other", 4)).toBe(0);
  expect(effortBarCount("high", "kiro", 4)).toBe(3);
  expect(effortBarCount("max", "kiro", 4)).toBe(4);
});

test("a picked model survives an engine change only when the engine offers it", () => {
  expect(keptModel("claude-opus-5.5", ["claude-opus-5.5", "auto"])).toBe("claude-opus-5.5");
  expect(keptModel("claude-opus-5.5", ["auto"])).toBe("");
});

test("the compaction switch says its threshold only when on", () => {
  expect(compactText({ autoCompact: true, compactAt: 60 }).label).toBe("Auto-compact on, 60%");
  expect(compactText({ autoCompact: false, compactAt: 60 }).label).toBe("Auto-compact off");
});
