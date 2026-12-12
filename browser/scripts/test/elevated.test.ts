import { expect, test } from "bun:test";
import { runsElevated } from "../shared/util.ts";

// This suite runs from a normal user shell, so a true answer here means the check misreads the platform.
test("a normal user shell is not elevated", () => {
  expect(runsElevated()).toBe(false);
});
