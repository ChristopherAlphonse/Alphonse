import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validate, validateText } from "../validate-workflow-security.ts";

const SHA = "a".repeat(40);
const good = `name: ci
on: push
jobs:
  build:
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@${SHA} # v4.1.0
        with:
          persist-credentials: false
`;

test("a pinned, commented, time-limited workflow has no issues", () => {
  expect(validateText(good, "ci.yml")).toEqual([]);
});

test("an action pinned to a tag is reported", () => {
  const issues = validateText(good.replace(`@${SHA}`, "@v4"), "ci.yml");
  expect(issues).toContain("ci.yml: actions/checkout@v4 is not pinned to a commit SHA");
});

test("a pinned action without a version comment is reported", () => {
  const issues = validateText(good.replace(" # v4.1.0", ""), "ci.yml");
  expect(issues).toEqual(["ci.yml: action step is missing a version comment"]);
});

test("checkout must not keep credentials", () => {
  const issues = validateText(
    good.replace("persist-credentials: false", "fetch-depth: 0"),
    "ci.yml",
  );
  expect(issues).toEqual(["ci.yml: checkout keeps the GitHub token"]);
});

test("contents: write is allowed only in the two release workflows", () => {
  const writing = `${good}permissions:\n  contents: write\n`;
  expect(validateText(writing, "ci.yml")).toEqual(["ci.yml: grants broad write permissions"]);
  expect(validateText(writing, "release.yml")).toEqual([]);
  expect(validateText(writing, "vscode-publish.yml")).toEqual([]);
  expect(validateText(`${good}permissions: write-all\n`, "release.yml")).toEqual([
    "release.yml: grants broad write permissions",
  ]);
});

test("a missing timeout and an unguarded schedule are reported", () => {
  expect(validateText(good.replace("timeout-minutes: 5", "runs-on: x"), "ci.yml")).toEqual([
    "ci.yml: no job timeout",
  ]);
  expect(validateText(`on:\n  schedule:\n    - cron: "0 0 * * *"\n${good}`, "ci.yml")).toEqual([
    "ci.yml: scheduled workflow has no concurrency group",
  ]);
  expect(
    validateText(
      `on:\n  schedule:\n    - cron: "0 0 * * *"\nconcurrency:\n  group: x\n${good}`,
      "ci.yml",
    ),
  ).toEqual([]);
});

test("workflow_dispatch must not be skipped by the factory label condition", () => {
  const gated = `on:
  pull_request:
    types: [labeled]
  workflow_dispatch:
jobs:
  build:
    if: contains(github.event.pull_request.labels.*.name, 'factory')
    timeout-minutes: 5
    steps: []
`;
  expect(validateText(gated, "ci.yml")).toEqual([
    "ci.yml: workflow_dispatch is skipped by the factory label condition",
  ]);
  const fixed = gated.replace(
    "if: contains(github.event.pull_request.labels.*.name, 'factory')",
    "if: github.event_name == 'workflow_dispatch' || contains(github.event.pull_request.labels.*.name, 'factory')",
  );
  expect(validateText(fixed, "ci.yml")).toEqual([]);
});

test("schedule must not be skipped by the factory label condition", () => {
  const label = "contains(github.event.pull_request.labels.*.name, 'factory')";
  const gated = `on:
  pull_request:
    types: [labeled]
  schedule:
    - cron: "0 0 * * *"
concurrency:
  group: x
jobs:
  audit:
    if: ${label}
    timeout-minutes: 5
    steps: []
`;
  expect(validateText(gated, "watch.yml")).toEqual([
    "watch.yml: schedule is skipped by the factory label condition",
  ]);
  const fixed = gated.replace(label, `github.event_name == 'schedule' || ${label}`);
  expect(validateText(fixed, "watch.yml")).toEqual([]);
});

test("a cancelling concurrency group must not be keyed by the label name", () => {
  const labeled = `on: pull_request
concurrency:
  group: ci-${"${{ github.event.pull_request.number }}-${{ github.event.label.name }}"}
  cancel-in-progress: true
${good.replace("on: push\n", "")}`;
  expect(validateText(labeled, "ci.yml")).toEqual([
    "ci.yml: concurrency group must not include the label name",
  ]);
});

test("validate scans only yml and yaml files under .github/workflows", () => {
  const root = mkdtempSync(join(tmpdir(), "wfsec-"));
  expect(validate(root)).toEqual({ count: 0, issues: [] });
  const dir = join(root, ".github", "workflows");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "a.yml"), good);
  writeFileSync(join(dir, "b.yaml"), "name: b\n");
  writeFileSync(join(dir, "notes.md"), "uses: x@v1");
  expect(validate(root)).toEqual({ count: 2, issues: ["b.yaml: no job timeout"] });
});
