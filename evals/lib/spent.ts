import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { arr, obj, parseObj, type Obj } from "../../src/lib/value.ts";

const MONEY_DIGITS = 3;

/** What a CLI says it used, in its own unit. Null means it reported none, which is not 0. */
type Price = {
  /** US dollars, from Claude Code and OpenCode. */
  cost: number | null;
  /** Kiro's credits. They are never converted to dollars. */
  credits: number | null;
};

/** The price of one or more run logs. */
export type Spent = Price & {
  logs: number;
  /** Logs that reported no price, such as a pass that was stopped. `cost` and `credits` leave them out. */
  unpriced: number;
};

/** Adds up reported figures, or returns null when there are none. */
const addKnown = (values: unknown[]): number | null =>
  values
    .filter((value) => typeof value === "number")
    .reduce<number | null>((sum, value) => (sum ?? 0) + value, null);

const creditsOf = (event: Obj): unknown[] =>
  arr(obj(event["data"])["meteringUsage"])
    .map(obj)
    .filter((usage) => usage["unit"] === "credit")
    .map((usage) => usage["value"]);

/**
 * The price one run log reports. The parser in `src/job/runs.ts` cannot be used here: it reads only
 * the project this process started in, and each sample has its own. `test/spent.test.ts` checks that
 * the two agree.
 */
export function logPrice(log: string): Price {
  const events = log
    .split("\n")
    .map(parseObj)
    .filter((event) => event !== null);
  const ofType = (type: string): Obj[] => events.filter((event) => event["type"] === type);
  // Claude's figure is a running total, so the last one in a log already holds the earlier ones.
  const claude = ofType("result")
    .map((event) => event["total_cost_usd"])
    .filter((cost) => typeof cost === "number")
    .slice(-1);
  const opencode = ofType("step_finish").map((event) => obj(event["part"])["cost"]);
  return {
    cost: addKnown([...claude, ...opencode]),
    credits: addKnown(ofType("metadata").flatMap(creditsOf)),
  };
}

/** Adds up every run log in a `runs` folder. A folder that does not exist has no logs. */
export function folderSpent(dir: string): Spent {
  const prices = (existsSync(dir) ? readdirSync(dir) : [])
    .filter((name) => name.endsWith(".jsonl"))
    .map((name) => logPrice(readFileSync(join(dir, name), "utf8")));
  return {
    cost: addKnown(prices.map((price) => price.cost)),
    credits: addKnown(prices.map((price) => price.credits)),
    logs: prices.length,
    unpriced: prices.filter((price) => price.cost === null && price.credits === null).length,
  };
}

/** Whether a sample's price is missing in whole or in part, so a total with it in is too low. */
export const isUnpriced = ({ logs, unpriced }: Spent): boolean => logs === 0 || unpriced > 0;

/** The total in each unit that was reported, or an empty string when none was. */
export function spentText(spent: Price[]): string {
  const cost = addKnown(spent.map((each) => each.cost));
  const credits = addKnown(spent.map((each) => each.credits));
  return [
    cost === null ? "" : `$${cost.toFixed(MONEY_DIGITS)}`,
    credits === null ? "" : `${credits.toFixed(MONEY_DIGITS)} credits`,
  ]
    .filter(Boolean)
    .join(" + ");
}
