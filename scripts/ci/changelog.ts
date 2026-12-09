#!/usr/bin/env bun
import { execFileSync } from "node:child_process";
import fs from "node:fs";

const RELEASE_COMMIT = /^chore(\([^)]*\))?: release /;

export function prepend(changelog: string, version: string, subjects: string[]): string {
  const lines = subjects
    .filter((subject) => !RELEASE_COMMIT.test(subject))
    .map((subject) => `- ${subject}`);
  const body = lines.length > 0 ? lines.join("\n") : "- Maintenance release.";
  const history = changelog.replace(/^# Changelog\s*/, "");
  return `# Changelog\n\n## ${version}\n\n${body}\n${history ? `\n${history}` : ""}`;
}

// Usage: changelog.ts VERSION [tag prefix, default v] [path, default .] [file, default CHANGELOG.md]
function main(): void {
  const [version, prefix = "v", path = ".", file = "CHANGELOG.md"] = process.argv.slice(2);
  if (!version) {
    throw new Error("usage: changelog.ts VERSION [prefix] [path] [file]");
  }
  const git = (...args: string[]): string =>
    execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  let lastTag = "";
  try {
    lastTag = git("describe", "--tags", "--abbrev=0", "--match", `${prefix}[0-9]*`);
  } catch {
    lastTag = "";
  }
  const range = lastTag ? [`${lastTag}..HEAD`] : [];
  const subjects = git("log", "--no-merges", "--format=%s", ...range, "--", path)
    .split("\n")
    .filter(Boolean);
  const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  fs.writeFileSync(file, prepend(current, version, subjects));
}

if (import.meta.main) {
  main();
}
