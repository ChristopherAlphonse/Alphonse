#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const PATTERNS = [
  { id: "curl-pipe-shell", severity: "high", re: /\bcurl\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba)?sh\b/i },
  { id: "wget-pipe-shell", severity: "high", re: /\bwget\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba)?sh\b/i },
  {
    id: "base64-pipe-shell",
    severity: "critical",
    re: /\bbase64\s+(?:-d|--decode)[^\n|]*\|\s*(?:ba)?sh\b/i,
  },
  {
    id: "private-key",
    severity: "critical",
    re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/,
  },
  {
    id: "remote-archive",
    severity: "medium",
    re: /(?:https?:)?\/\/[^\s"'`)>]+\.(?:tgz|tar\.gz|zip|whl)\b/i,
  },
];

const EXTENSIONS = new Set([
  ".js",
  ".cjs",
  ".mjs",
  ".ts",
  ".sh",
  ".yml",
  ".yaml",
  ".json",
  ".toml",
  ".py",
]);
const SKIP_DIRS = new Set([".git", "node_modules", "dist", "artifacts"]);
const MAX_BYTES = 1024 * 1024;

function isCandidate(name) {
  return (
    EXTENSIONS.has(path.extname(name).toLowerCase()) ||
    /^(?:Dockerfile|Makefile)$/.test(path.basename(name))
  );
}

function collectFiles(root, useGit) {
  if (useGit) {
    try {
      const output = execFileSync("git", ["ls-files", "-z"], {
        cwd: root,
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
      });
      return output.split("\0").filter(Boolean).filter(isCandidate);
    } catch {
      // Fall back to a filesystem walk when the folder is not a git checkout.
    }
  }

  const found = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(full);
      } else if (isCandidate(entry.name)) {
        found.push(path.relative(root, full));
      }
    }
  }
  walk(root);
  return found;
}

function scan({ root = process.cwd(), useGit = true } = {}) {
  const files = collectFiles(root, useGit);
  const findings = [];

  for (const relative of files) {
    const absolute = path.join(root, relative);
    let stat;
    try {
      stat = fs.statSync(absolute);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size > MAX_BYTES) continue;

    let text;
    try {
      text = fs.readFileSync(absolute, "utf8");
    } catch {
      continue;
    }

    text.split(/\r?\n/).forEach((line, index) => {
      for (const pattern of PATTERNS) {
        if (!pattern.re.test(line)) continue;
        findings.push({
          file: relative.split(path.sep).join("/"),
          line: index + 1,
          pattern: pattern.id,
          severity: pattern.severity,
          match: "[redacted]",
        });
      }
    });
  }

  const counts = { critical: 0, high: 0, medium: 0 };
  for (const finding of findings) counts[finding.severity] += 1;

  return {
    generatedAt: new Date().toISOString(),
    filesScanned: files.length,
    patterns: PATTERNS.map(({ id, severity }) => ({ id, severity })),
    counts,
    findings,
  };
}

function main() {
  const report = scan();
  if (process.argv.includes("--json")) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(
      `${report.filesScanned} files scanned; ${report.findings.length} findings\n`,
    );
  }
}

if (require.main === module) main();

module.exports = { PATTERNS, scan };
