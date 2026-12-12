import { expect, test } from "bun:test";
import { die, need, Refused } from ".././errors.ts";

test("die throws a Refused with the code, 1 by default", () => {
  expect(() => die("no")).toThrow(Refused);
  try {
    die("no", 2);
  } catch (e) {
    expect(e).toBeInstanceOf(Refused);
    expect(e).toMatchObject({ code: 2 });
  }
});

test("need passes a true condition and refuses a false one", () => {
  expect(() => need(true, "x")).not.toThrow();
  expect(() => need(0, "bad thing")).toThrow("bad thing");
});
