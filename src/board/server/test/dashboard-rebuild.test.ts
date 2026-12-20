import { afterEach, expect, spyOn, test } from "bun:test";
import { existsSync, readFileSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { SKILL_DIR } from "../../../job/state.ts";
import * as hashing from "../dashboard-hash.ts";
import { DASH_DIR, rebuildDashboard } from "../dashboard.ts";

const POLLS = 5;
const SOURCE = join(DASH_DIR, "tsconfig.json");
const canRebuild = existsSync(join(SKILL_DIR, "node_modules", "react"));

const spy = spyOn(hashing, "dashboardSourceHash");
afterEach(() => spy.mockClear());

test.skipIf(!canRebuild)("polls with no source change hash the sources at most once", () => {
  for (let poll = 0; poll < POLLS; poll++) {
    rebuildDashboard();
  }
  expect(spy.mock.calls.length).toBeLessThanOrEqual(1);
});

test.skipIf(!canRebuild)("touching a source makes the next poll check again", () => {
  rebuildDashboard();
  spy.mockClear();
  const text = readFileSync(SOURCE);
  const now = new Date();
  utimesSync(SOURCE, now, now);
  rebuildDashboard();
  expect(spy.mock.calls.length).toBe(1);
  expect(readFileSync(SOURCE)).toEqual(text);
});
