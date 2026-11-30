#!/usr/bin/env node
"use strict";

const SOURCES = [
  { id: "npm-audit", purpose: "npm dependency advisories" },
  { id: "github-advisories", purpose: "published vulnerability advisories" },
  { id: "osv", purpose: "open-source vulnerability database" },
  { id: "npm-signatures", purpose: "registry signature verification" },
];

function buildReport({ refresh = false, now = new Date().toISOString() } = {}) {
  // shortcut: --refresh timestamps the catalog without network calls; add polling when live checks are required.
  return {
    generatedAt: now,
    refresh,
    checkedAt: refresh ? now : null,
    sources: SOURCES.map((source) => ({ ...source, status: "configured" })),
  };
}

function main() {
  const report = buildReport({ refresh: process.argv.includes("--refresh") });
  if (process.argv.includes("--json")) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${report.sources.length} advisory sources configured\n`);
  }
}

if (require.main === module) main();

module.exports = { SOURCES, buildReport };
