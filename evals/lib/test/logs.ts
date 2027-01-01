import type { Harness } from "../../../src/tick/core/env.ts";

const DEAD_PID = 999_999_999;

/** One run log as Alphonse saves it: its header, the CLI's own events, then the end line. */
export const logText = (harness: Harness, events: object[]): string =>
  [
    { alphonse: "run", source: "eval", harness, job: "fx-1", stage: "build", pid: DEAD_PID },
    ...events,
    { alphonse: "end", exit: 0, end: "2026-12-26T10:01:00Z" },
  ]
    .map((event) => `${JSON.stringify(event)}\n`)
    .join("");

const step = (sessionID: string, cost?: number) => ({
  type: "step_finish",
  sessionID,
  part: { tokens: { input: 4, output: 2 }, ...(cost !== undefined && { cost }) },
});
const metered = (value: number, unit = "credit") => ({
  type: "metadata",
  data: { meteringUsage: [{ value, unit }] },
});

type LogCase = {
  name: string;
  harness: Harness;
  events: object[];
  price: { cost: number | null; credits: number | null };
};

/** Invented logs, with the price each one reports. */
export const LOGS: LogCase[] = [
  {
    name: "the last result holds the whole pass",
    harness: "claude",
    events: [
      { type: "result", result: "started a subagent", total_cost_usd: 0.2 },
      { type: "result", result: "done", total_cost_usd: 0.5 },
    ],
    price: { cost: 0.5, credits: null },
  },
  {
    name: "a stopped pass has no price",
    harness: "claude",
    events: [{ type: "assistant", message: { id: "m1", usage: { input_tokens: 4 } } }],
    price: { cost: null, credits: null },
  },
  {
    name: "steps are added up",
    harness: "opencode",
    events: [step("ses_main", 0.25), step("ses_main", 0.5)],
    price: { cost: 0.75, credits: null },
  },
  {
    name: "a free model reports 0, which is a price",
    harness: "opencode",
    events: [step("ses_main", 0)],
    price: { cost: 0, credits: null },
  },
  {
    name: "steps without a cost have no price",
    harness: "opencode",
    events: [step("ses_main")],
    price: { cost: null, credits: null },
  },
  {
    name: "credits are added up and stay credits",
    harness: "kiro",
    events: [metered(0.25), metered(0.5), metered(9, "token")],
    price: { cost: null, credits: 0.75 },
  },
  {
    name: "a stopped pass has no price",
    harness: "kiro",
    events: [{ type: "sessionUpdate", data: { update: { sessionUpdate: "tool_call" } } }],
    price: { cost: null, credits: null },
  },
];
