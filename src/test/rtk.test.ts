import { expect, test } from "bun:test";
import { join } from "node:path";
import { rtk } from "../lib/rtk.ts";

test("rule 1, ANSI noise: color and cursor codes are removed", () => {
  expect(rtk("\x1b[31mred\x1b[0m\n\x1b[2Kdone\n")).toBe("red\ndone");
});

test("rule 2, carriage returns: a progress bar keeps only its final state", () => {
  expect(rtk("10%\r50%\r100%\nok\r\nnext\r\n")).toBe("100%\nok\nnext");
});

test("rule 3, trailing whitespace: spaces and tabs at line ends are removed", () => {
  expect(rtk("one  \t\ntwo\t \n")).toBe("one\ntwo");
});

test("rule 4, blank lines: runs collapse to one and the ends are trimmed", () => {
  expect(rtk("\n\n \na\n\n\n\nb\n\n\n")).toBe("a\n\nb");
});

test("rule 5, repeated lines: an adjacent run becomes the line with [xN]", () => {
  expect(rtk(`${"Compiling...\n".repeat(40)}done\n`)).toBe("Compiling... [x40]\ndone");
});

test("rule 6, exact duplicates: a line already kept earlier is dropped", () => {
  expect(rtk("Error: a\n  at f\n}\nError: b\n  at f\n}\n")).toBe("Error: a\n  at f\n}\nError: b");
});

test("rule 7, never longer: input that cannot shrink comes back unchanged", () => {
  expect(rtk("x\nx")).toBe("x\nx"); // "x [x2]" would be longer
  expect(rtk("abc")).toBe("abc");
  for (const input of ["", "\n", "a\r\n", "\x1b[0m", "a\na", "a\n\na", " \t", "a [x2]\na"]) {
    expect(rtk(input).length).toBeLessThanOrEqual(input.length);
  }
});

test("lines that differ only in color or trailing spaces count as identical", () => {
  expect(rtk("warn\n\x1b[33mwarn\x1b[0m\nwarn  \nend\nwarn\n")).toBe("warn [x3]\nend");
});

test("lines that differ by one character are all kept, and empty input stays empty", () => {
  expect(rtk("test 1 ok\ntest 2 ok\ntest 3 ok\n")).toBe("test 1 ok\ntest 2 ok\ntest 3 ok");
  expect(rtk("")).toBe("");
});

test("run as a script, it filters stdin to stdout", () => {
  const r = Bun.spawnSync([process.execPath, join(import.meta.dir, "..", "rtk.ts")], {
    stdin: Buffer.from("a\na\na\n\n\n\x1b[31mb\x1b[0m  \n"),
  });
  expect(r.exitCode).toBe(0);
  expect(r.stdout.toString()).toBe("a [x3]\n\nb\n");
});
