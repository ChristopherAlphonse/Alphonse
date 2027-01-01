import { expect, test } from "bun:test";
import type { Spent } from "../spent.ts";
import { type Row, summarize } from "../summary.ts";

const PASS = { pass: true, failures: [] };
const NO_PRICE: Spent = { cost: null, credits: null, logs: 1, unpriced: 1 };
const dollars = (cost: number): Spent => ({ cost, credits: null, logs: 1, unpriced: 0 });
const credits = (value: number): Spent => ({ cost: null, credits: value, logs: 1, unpriced: 0 });

const row = (id: string, sample: number, spent: Spent): Row => ({
  case: id,
  sample,
  cli: "claude",
  exit: 0,
  verdict: PASS,
  body: null,
  spent,
});

const summaryOf = (rows: Row[], baseline: Parameters<typeof summarize>[0]["baseline"] = null) =>
  summarize({
    name: "demo",
    cli: "claude",
    samples: 2,
    cases: [{ id: "one" }, { id: "two", control: true }],
    rows,
    baseline,
  });

test("each case and the whole run show what they spent", () => {
  const text = summaryOf([
    row("one", 1, dollars(0.5)),
    row("one", 2, dollars(0.25)),
    row("two", 1, dollars(1)),
  ]);
  expect(text).toContain("| one | 2/2 | pass | none | $0.750 |");
  expect(text).toContain("| two (control) | 1/1 | pass | none | $1.000 |");
  expect(text).toContain("Spent: $1.750 on 3 sample(s).");
  expect(text).not.toContain("npriced");
});

test("a sample without a price is counted and named, never shown as $0", () => {
  const text = summaryOf([
    row("one", 1, dollars(0.5)),
    row("one", 2, NO_PRICE),
    row("two", 1, { cost: null, credits: null, logs: 0, unpriced: 0 }),
  ]);
  expect(text).toContain("| one | 2/2 | pass | none | $0.500, 1 unpriced |");
  expect(text).toContain("| two (control) | 1/1 | pass | none | 1 unpriced |");
  expect(text).toContain("Spent: $0.500 on 3 sample(s)");
  expect(text).toContain("2 unpriced: one #2, two #1.");
  expect(text).not.toContain("$0.000");
});

test("a run in which nothing was priced says so", () => {
  expect(summaryOf([row("one", 1, NO_PRICE)])).toContain("Spent: unknown on 1 sample(s)");
});

test("a sample priced in only some of its logs is named too", () => {
  const text = summaryOf([row("one", 1, { ...dollars(0.5), logs: 2, unpriced: 1 })]);
  expect(text).toContain("$0.500, 1 unpriced");
  expect(text).toContain("1 unpriced: one #1.");
});

test("credits stay credits, beside dollars", () => {
  const text = summaryOf([row("one", 1, credits(0.25)), row("two", 1, dollars(0.5))]);
  expect(text).toContain("| one | 1/1 | pass | none | 0.250 credits |");
  expect(text).toContain("Spent: $0.500 + 0.250 credits on 2 sample(s).");
});

test("a baseline saved before rows had a price still compares", () => {
  const text = summaryOf([row("one", 1, dollars(0.5))], [{ case: "one", verdict: PASS }]);
  expect(text).toContain("| one | 1/1 | pass | pass | $0.500 |");
});
