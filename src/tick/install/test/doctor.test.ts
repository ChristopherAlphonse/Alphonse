import { expect, test } from "bun:test";
import { diagnose, type Probe, type SandboxState } from "../doctor.ts";

const probe = (
  replies: Record<string, { code: number; out: string }>,
  { present = true } = {},
): Probe => ({
  which: (program) => (present ? `/bin/${program}` : null),
  run: (program, args) => replies[`${program} ${args.join(" ")}`] ?? { code: 1, out: "" },
});

const HEALTHY = {
  "kiro-cli --version": { code: 0, out: "kiro-cli 3.11.1" },
  "kiro-cli chat --help": { code: 0, out: "--v3  engine" },
  "kiro-cli whoami": { code: 0, out: "Logged in\nEmail: a@b" },
  "kiro-cli settings memory.mode": {
    code: 0,
    out: 'memory.mode = "disabled" (global)',
  },
};

const failing = (found: ReturnType<typeof diagnose>) =>
  found.filter((finding) => !finding.ok).map((finding) => finding.name);

test("a healthy kiro setup passes every check", () => {
  expect(failing(diagnose("kiro", probe(HEALTHY), []))).toEqual([]);
});

test("kiro with memory on, no --v3, no login and policy drift fails each of those checks", () => {
  const sick = {
    ...HEALTHY,
    "kiro-cli chat --help": { code: 0, out: "no engine flag" },
    "kiro-cli whoami": { code: 1, out: "" },
    "kiro-cli settings memory.mode": {
      code: 0,
      out: 'memory.mode = "enabled" (global)',
    },
  };
  expect(failing(diagnose("kiro", probe(sick), ["a differs"]))).toEqual([
    "policy files",
    "kiro --v3 flag",
    "kiro login",
    "kiro memory",
  ]);
});

test("an unset memory.mode counts as off, since Kiro defaults to off", () => {
  const unset = {
    ...HEALTHY,
    "kiro-cli settings memory.mode": { code: 1, out: "No value" },
  };
  expect(failing(diagnose("kiro", probe(unset), []))).toEqual([]);
});

test("a missing CLI fails on PATH and skips the kiro-only checks", () => {
  const found = diagnose("kiro", probe({}, { present: false }), []);
  expect(found.map((finding) => finding.name)).toEqual([
    "kiro-cli on PATH",
    "policy files",
    "agent sandbox",
  ]);
  expect(failing(found)).toEqual(["kiro-cli on PATH"]);
});

test("claude and opencode get only the shared checks", () => {
  expect(diagnose("claude", probe({}), []).map((finding) => finding.name)).toEqual([
    "claude on PATH",
    "policy files",
    "agent sandbox",
  ]);
});

test("a wanted read_write mode fails while memory is disabled and passes once it is read_write", () => {
  expect(failing(diagnose("kiro", probe(HEALTHY), [], "read_write"))).toEqual(["kiro memory"]);
  const on = {
    ...HEALTHY,
    "kiro-cli settings memory.mode": { code: 0, out: 'memory.mode = "read_write" (global)' },
  };
  expect(failing(diagnose("kiro", probe(on), [], "read_write"))).toEqual([]);
});

test("the sandbox passes only when it started and refused the checkout write, and off is reported as off", () => {
  const base: SandboxState = { enabled: true, missing: [], started: true, blocked: true };
  const sandboxOf = (state: SandboxState) =>
    diagnose("claude", probe({}), [], "disabled", state).find(
      (finding) => finding.name === "agent sandbox",
    );
  expect(sandboxOf(base)).toMatchObject({ ok: true });
  expect(sandboxOf({ ...base, blocked: false })).toMatchObject({
    ok: false,
    detail: expect.stringContaining("wrote the checkout"),
  });
  expect(sandboxOf({ ...base, started: false })).toMatchObject({
    ok: false,
    detail: expect.stringContaining("could not write its own temp folder"),
  });
  expect(sandboxOf({ ...base, missing: ["srt", "bwrap"] })).toMatchObject({
    ok: false,
    detail: "missing srt, bwrap",
    fix: expect.stringContaining("bun add -g @anthropic-ai/sandbox-runtime"),
  });
  expect(sandboxOf({ ...base, enabled: false })).toMatchObject({
    ok: true,
    detail: expect.stringContaining("off"),
  });
});
