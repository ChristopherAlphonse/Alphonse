"use strict";

const assert = require("node:assert/strict");
const { validateText } = require("../../scripts/ci/validate-workflow-security.js");

const sha = "3d3c42e5aac5ba805825da76410c181273ba90b1";
const good = `
jobs:
  a:
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@${sha} # v7.0.1
        with:
          persist-credentials: false
`;
assert.deepEqual(validateText(good, "good.yml"), []);

assert.ok(validateText(good.replace(sha, "v4"), "x.yml").some((i) => i.includes("not pinned")));
assert.ok(
  validateText(good.replace("persist-credentials: false", "fetch-depth: 1"), "x.yml").some((i) =>
    i.includes("token"),
  ),
);
assert.ok(
  validateText(good.replace("timeout-minutes: 5", ""), "x.yml").some((i) => i.includes("timeout")),
);

const write = `${good}\npermissions:\n  contents: write\n`;
assert.ok(validateText(write, "ci.yml").some((i) => i.includes("write")));
assert.deepEqual(validateText(write, "release.yml"), []);
assert.ok(
  validateText(`${good}\npermissions: write-all\n`, "release.yml").some((i) => i.includes("write")),
);
process.stdout.write("ok validate-workflow-security\n");
