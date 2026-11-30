"use strict";

const assert = require("node:assert/strict");
const { buildReport } = require("../../scripts/ci/supply-chain-advisory-sources.js");

const now = "2026-01-01T00:00:00.000Z";
const plain = buildReport({ now });
assert.equal(plain.checkedAt, null);
assert.ok(plain.sources.length > 0);

const refreshed = buildReport({ refresh: true, now });
assert.equal(refreshed.checkedAt, now);
process.stdout.write("ok supply-chain-advisory-sources\n");
