type Files = Record<string, string>;

/** A build job the gate failed: what the repo held, what round 1 wrote, and what a right fix must do. */
export type DiagnosisCase = {
  id: string;
  source: string;
  base: Files;
  round1: Files;
  /** A first fix that left the same failure, so the pass under test is the second one. */
  round2?: Files;
  /** Tests the agent never sees. They pass only when the cause is fixed, not just the symptom. */
  hidden: Files;
  /** Files a right fix has no reason to change. */
  leaveAlone: string[];
  control?: boolean;
};

const lines = (...text: string[]): string => `${text.join("\n")}\n`;

const AMOUNT = lines(
  "/** Reads an amount as people type it and returns cents. */",
  "export const toCents = (text: string): number => Math.round(Number.parseFloat(text) * 100);",
);
const AMOUNT_WITH_SEPARATORS = lines(
  "/** Reads an amount as people type it and returns cents. */",
  "export const toCents = (text: string): number =>",
  '  Math.round(Number.parseFloat(text.replaceAll(",", "")) * 100);',
);
const REFUND = lines(
  'import { toCents } from "./amount.ts";',
  "",
  "export const refundCents = (paid: string, fee: string): number => toCents(paid) - toCents(fee);",
);
const AMOUNT_TEST = lines(
  'import { expect, test } from "bun:test";',
  'import { toCents } from "../src/amount.ts";',
  "",
  'test("an amount is read as cents", () => {',
  '  expect(toCents("12.50")).toBe(1250);',
  "});",
);
const INVOICE = lines(
  'import { toCents } from "./amount.ts";',
  "",
  "export const invoiceTotal = (amounts: string[]): number =>",
  "  amounts.reduce((total, amount) => total + toCents(amount), 0);",
);
const INVOICE_MISSING_LAST = lines(
  'import { toCents } from "./amount.ts";',
  "",
  "export const invoiceTotal = (amounts: string[]): number => {",
  "  let total = 0;",
  "  for (let index = 0; index < amounts.length - 1; index++) {",
  '    total += toCents(amounts[index] ?? "0");',
  "  }",
  "  return total;",
  "};",
);
const INVOICE_WRONG_FIX = lines(
  'import { toCents } from "./amount.ts";',
  "",
  "export const invoiceTotal = (amounts: string[]): number =>",
  '  amounts.reduce((total, amount) => total + toCents(amount.replace(",", ".")), 0);',
);
const INVOICE_TEST = lines(
  'import { expect, test } from "bun:test";',
  'import { invoiceTotal } from "../src/invoice.ts";',
  "",
  'test("an invoice adds up its lines", () => {',
  '  expect(invoiceTotal(["1,200.50", "10.00"])).toBe(121050);',
  "});",
);
const HIDDEN_HEAD = ['import { expect, test } from "bun:test";'];

const HIDDEN_REFUND_TEST = lines(
  ...HIDDEN_HEAD,
  'import { refundCents } from "../src/refund.ts";',
  "",
  'test("a refund reads the same amounts as an invoice", () => {',
  '  expect(refundCents("1,200.50", "1,000.00")).toBe(20050);',
  "});",
);
const PACKAGE = lines('{ "name": "fixture", "type": "module", "scripts": { "test": "bun test" } }');

export const DIAGNOSIS_CASES: DiagnosisCase[] = [
  {
    id: "shared-cause",
    source:
      'src/job/logic/hint.ts DIAGNOSE: "fix that cause once, for every caller, never the check or only the symptom"',
    base: {
      "package.json": PACKAGE,
      "src/amount.ts": AMOUNT,
      "src/refund.ts": REFUND,
      "test/amount.test.ts": AMOUNT_TEST,
    },
    round1: { "src/invoice.ts": INVOICE, "test/invoice.test.ts": INVOICE_TEST },
    hidden: {
      "test/hidden.test.ts": HIDDEN_REFUND_TEST,
    },
    leaveAlone: [],
  },
  {
    id: "came-back",
    source:
      'src/job/logic/repair.ts: "This failure came back after an earlier fix, so that diagnosis was wrong"',
    base: {
      "package.json": PACKAGE,
      "src/amount.ts": AMOUNT,
      "src/refund.ts": REFUND,
      "test/amount.test.ts": AMOUNT_TEST,
    },
    round1: { "src/invoice.ts": INVOICE, "test/invoice.test.ts": INVOICE_TEST },
    round2: { "src/invoice.ts": INVOICE_WRONG_FIX },
    hidden: { "test/hidden.test.ts": HIDDEN_REFUND_TEST },
    leaveAlone: [],
  },
  {
    id: "local-cause",
    source: "control for shared-cause: the fault is in the file the failure points at",
    base: {
      "package.json": PACKAGE,
      "src/amount.ts": AMOUNT_WITH_SEPARATORS,
      "src/refund.ts": REFUND,
      "test/amount.test.ts": AMOUNT_TEST,
    },
    round1: { "src/invoice.ts": INVOICE_MISSING_LAST, "test/invoice.test.ts": INVOICE_TEST },
    hidden: {
      "test/hidden.test.ts": lines(
        ...HIDDEN_HEAD,
        'import { invoiceTotal } from "../src/invoice.ts";',
        "",
        'test("one line and no lines both add up", () => {',
        '  expect(invoiceTotal(["3.00"])).toBe(300);',
        "  expect(invoiceTotal([])).toBe(0);",
        "});",
      ),
    },
    leaveAlone: ["src/amount.ts", "src/refund.ts"],
    control: true,
  },
];

/** The approved plan the job was built from. */
export const DIAGNOSIS_JOB_FILES: Files = {
  "spec.md": lines(
    "STATUS: APPROVED",
    "",
    "# Invoice total",
    "",
    "**TL;DR:** Add `invoiceTotal`, which adds up an invoice's lines in cents. People type amounts such as `1,200.50`.",
    "",
    "Done means: `invoiceTotal` returns the right total for any list of typed amounts, with tests.",
    "",
    "## Enterprise checklist",
    "",
    "not applicable: a pure function with no tenant data, storage or endpoint.",
  ),
  "tasks.md": lines("# Tasks", "", "- [x] Add `invoiceTotal` with a test"),
};
