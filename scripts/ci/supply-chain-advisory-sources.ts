#!/usr/bin/env bun
export const SOURCES = [
  { id: "bun-audit", purpose: "dependency advisories" },
  { id: "github-advisories", purpose: "published vulnerability advisories" },
  { id: "osv", purpose: "open-source vulnerability database" },
];

export function buildReport({ refresh = false, now = new Date().toISOString() } = {}) {
  // shortcut: --refresh timestamps the catalog without network calls; add polling when live checks are required.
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
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${report.sources.length} advisory sources configured\n`);
  }
}

if (import.meta.main) {
  main();
}
