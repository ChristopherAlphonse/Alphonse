import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { block } from "../block.ts";

test("block writes the reason to stderr and exits with 2", () => {
  const write = spyOn(fs, "writeSync").mockImplementation(() => 0);
  const exit = spyOn(process, "exit").mockImplementation(() => {
    throw new Error("exited");
  });
  try {
    expect(() => block("why not")).toThrow("exited");
    expect(write).toHaveBeenCalledWith(
      2,
      "blocked by the alphonse policy: why not. Take the alternative named here if there is one; do not hunt for another way around it. If the work cannot go on without it, stop and report BLOCKED with this exact command, or ask the user to run it.\n",
    );
    expect(exit).toHaveBeenCalledWith(2);
  } finally {
    write.mockRestore();
    exit.mockRestore();
  }
});
