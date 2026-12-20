#!/usr/bin/env bun
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { JSON_INDENT } from "../../src/lib/json.ts";

// oxlint-disable-next-line no-magic-numbers -- the definition of a mebibyte
const BYTES_PER_MIB = 1024 * 1024;
const MAX_GIT_OUTPUT_MIB = 16;

type Severity = "critical" | "high" | "medium";

export const PATTERNS: { id: string; severity: Severity; re: RegExp }[] = [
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
const MAX_BYTES = BYTES_PER_MIB;

function isCandidate(name: string): boolean {
  return (
    EXTENSIONS.has(path.extname(name).toLowerCase()) ||
    /^(?:Dockerfile|Makefile)$/.test(path.basename(name))
  );
}

function collectFiles(root: string, useGit: boolean): string[] {
  if (useGit) {
    try {
      const output = execFileSync("git", ["ls-files", "-z"], {
        cwd: root,
        encoding: "utf8",
        maxBuffer: MAX_GIT_OUTPUT_MIB * BYTES_PER_MIB,
      });
      return output.split("\0").filter(Boolean).filter(isCandidate);
    } catch {
      // Fall back to a filesystem walk when the folder is not a git checkout.
    }
  }

  const found: string[] = [];
  function walk(dir: string): void {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) {
          walk(full);
        }
      } else if (isCandidate(entry.name)) {
        found.push(path.relative(root, full));
      }
    }
  }
  walk(root);
  return found;
}

export function scan({ root = process.cwd(), useGit = true } = {}) {
  const files = collectFiles(root, useGit);
  const findings: {
    file: string;
    line: number;
    pattern: string;
    severity: Severity;
    match: string;
  }[] = [];

  for (const relative of files) {
    const absolute = path.join(root, relative);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(absolute);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size > MAX_BYTES) {
      continue;
    }

    let text: string;
    try {
      text = fs.readFileSync(absolute, "utf8");
    } catch {
      continue;
    }

    for (const [index, line] of text.split(/\r?\n/).entries()) {
      for (const pattern of PATTERNS) {
        if (!pattern.re.test(line)) {
          continue;
        }
        findings.push({
          file: relative.split(path.sep).join("/"),
          line: index + 1,
          pattern: pattern.id,
          severity: pattern.severity,
          match: "[redacted]",
        });
      }
    }
  }

  const counts = { critical: 0, high: 0, medium: 0 };
  for (const finding of findings) {
    counts[finding.severity] += 1;
  }

  return {
    generatedAt: new Date().toISOString(),
    filesScanned: files.length,
    patterns: PATTERNS.map(({ id, severity }) => ({ id, severity })),
    counts,
    findings,
  };
}

function main(): void {
  const report = scan();
  if (process.argv.includes("--json")) {
    process.stdout.write(`${JSON.stringify(report, null, JSON_INDENT)}\n`);
  } else {
    process.stdout.write(
      `${report.filesScanned} files scanned; ${report.findings.length} findings\n`,
    );
  }
}

if (import.meta.main) {
  main();
}
