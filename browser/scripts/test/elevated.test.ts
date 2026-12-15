import { expect, test } from "bun:test";
import { runsElevated } from "../shared/util.ts";

test("a normal user shell is not elevated", () => {
  expect(runsElevated()).toBe(false);
});
