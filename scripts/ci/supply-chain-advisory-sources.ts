#!/usr/bin/env bun
import { JSON_INDENT } from "../../src/lib/json.ts";

export const SOURCES = [
  { id: "bun-audit", purpose: "dependency advisories" },
  { id: "github-advisories", purpose: "published vulnerability advisories" },
  { id: "osv", purpose: "open-source vulnerability database" },
];

export function buildReport({ refresh = false, now = new Date().toISOString() } = {}) {
  return {
    generatedAt: now,
    refresh,
    checkedAt: refresh ? now : null,
    sources: SOURCES.map((source) => ({ ...source, status: "configured" })),
  };
}

function main(): void {
  const report = buildReport({ refresh: process.argv.includes("--refresh") });
  if (process.argv.includes("--json")) {
    process.stdout.write(`${JSON.stringify(report, null, JSON_INDENT)}\n`);
  } else {
    process.stdout.write(`${report.sources.length} advisory sources configured\n`);
  }
}

if (import.meta.main) {
  main();
}
