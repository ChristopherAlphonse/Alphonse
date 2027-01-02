#!/usr/bin/env bun
import fs from "node:fs";
import path from "node:path";

const WORKFLOWS_ALLOWED_CONTENTS_WRITE = [
  "release.yml",
  "vscode-publish.yml",
  "browser-publish.yml",
];

export function validateText(text: string, name: string): string[] {
  const issues: string[] = [];
  const uses = [...text.matchAll(/^\s*(?:-\s*)?uses:\s*(\S+)/gm)].map(([, target = ""]) => target);

  for (const ref of uses) {
    if (!/@[0-9a-f]{40}$/.test(ref)) {
      issues.push(`${name}: ${ref} is not pinned to a commit SHA`);
    }
  }
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(?:-\s*)?uses:\s*/.test(line) && !/#\s*v\d+\.\d+\.\d+/.test(line)) {
      issues.push(`${name}: action step is missing a version comment`);
    }
  }

  if (text.includes("actions/checkout@") && !/persist-credentials:\s*false/.test(text)) {
    issues.push(`${name}: checkout keeps the GitHub token`);
  }
  const writeAllowed = WORKFLOWS_ALLOWED_CONTENTS_WRITE.includes(name);
  const grantsBroadWrite =
    /\bwrite-all\b/.test(text) || (!writeAllowed && /^\s*contents:\s*write\s*$/m.test(text));
  if (grantsBroadWrite) {
    issues.push(`${name}: grants broad write permissions`);
  }
  if (!/timeout-minutes:\s*\d+/.test(text)) {
    issues.push(`${name}: no job timeout`);
  }
  if (/schedule:/.test(text) && !/concurrency:/.test(text)) {
    issues.push(`${name}: scheduled workflow has no concurrency group`);
  }
  const isLabelGated = /contains\(github\.event\.pull_request\.labels\.\*\.name, 'factory'\)/.test(
    text,
  );
  if (
    text.includes("workflow_dispatch:") &&
    isLabelGated &&
    !text.includes("github.event_name == 'workflow_dispatch'")
  ) {
    issues.push(`${name}: workflow_dispatch is skipped by the factory label condition`);
  }
  if (
    /^\s*schedule:/m.test(text) &&
    isLabelGated &&
    !text.includes("github.event_name == 'schedule'")
  ) {
    issues.push(`${name}: schedule is skipped by the factory label condition`);
  }
  const concurrencyGroup = /^\s*group:\s*(.+)$/m.exec(text)?.[1] ?? "";
  if (
    /cancel-in-progress:\s*true/.test(text) &&
    concurrencyGroup.includes("github.event.label.name")
  ) {
    issues.push(`${name}: concurrency group must not include the label name`);
  }

  return issues;
}

export function validate(root = process.cwd()): { count: number; issues: string[] } {
  const dir = path.join(root, ".github", "workflows");
  if (!fs.existsSync(dir)) {
    return { count: 0, issues: [] };
  }

  const issues: string[] = [];
  const files = fs
    .readdirSync(dir)
    .filter((name) => /\.(?:yml|yaml)$/.test(name))
    .sort();
  for (const name of files) {
    issues.push(...validateText(fs.readFileSync(path.join(dir, name), "utf8"), name));
  }
  return { count: files.length, issues };
}

function main(): void {
  const { count, issues } = validate();
  if (issues.length > 0) {
    for (const issue of issues) {
      process.stderr.write(`${issue}\n`);
    }
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`workflow security: OK (${count} workflows)\n`);
}

if (import.meta.main) {
  main();
}
