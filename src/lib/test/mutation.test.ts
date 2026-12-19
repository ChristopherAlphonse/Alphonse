import { expect, test } from "bun:test";
import { applyMutant, type Mutant } from "./mutation.ts";

const mutant: Mutant = {
  id: "flip",
  file: "a.ts",
  find: "left === right",
  replace: "left !== right",
  test: "a.test.ts",
};

test("applyMutant replaces exactly one occurrence", () => {
  expect(applyMutant("if (left === right) { return other; }", mutant)).toBe(
    "if (left !== right) { return other; }",
  );
});

test("applyMutant refuses missing, repeated, empty or no-op targets", () => {
  expect(() => applyMutant("if (left === other)", mutant)).toThrow("exactly once");
  expect(() => applyMutant("left === right; left === right", mutant)).toThrow("exactly once");
  expect(() => applyMutant("anything", { ...mutant, find: "" })).toThrow("must not be empty");
  expect(() => applyMutant("left === right", { ...mutant, replace: mutant.find })).toThrow(
    "must differ",
  );
});
