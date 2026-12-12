#!/usr/bin/env bun
import { execFileSync } from "node:child_process";

const SHOWN_TAGS = 3;

const FIRST_RELEASE = "1.0.0";
const PATCH_TYPES = new Set(["fix", "perf", "refactor", "revert"]);

type Commit = { subject: string; body?: string };

export function bumpFor(commits: Commit[]): "major" | "minor" | "patch" | null {
  let bump: "minor" | "patch" | null = null;
  for (const { subject, body = "" } of commits) {
    const match = /^(\w+)(?:\([^)]*\))?(!)?:/.exec(subject);
    if (!match) {
      continue;
    }
    const [, type = "", breaking] = match;
    if (breaking || /^BREAKING[ -]CHANGE:/m.test(body)) {
      return "major";
    }
    if (type === "feat") {
      bump = "minor";
    } else if (PATCH_TYPES.has(type) && bump === null) {
      bump = "patch";
    }
  }
  return bump;
}

export function nextVersion(lastTag: string, commits: Commit[]): string | null {
  if (!lastTag) {
    return commits.length > 0 && bumpFor(commits) ? FIRST_RELEASE : null;
  }
  const bump = bumpFor(commits);
  if (!bump) {
    return null;
  }
  const [major = 0, minor = 0, patch = 0] = lastTag.replace(/^v/, "").split(".").map(Number);
  if (bump === "major") {
    return `${major + 1}.0.0`;
  }
  if (bump === "minor") {
    return `${major}.${minor + 1}.0`;
  }
  return `${major}.${minor}.${patch + 1}`;
}

// Release tags that exist but are not reachable from HEAD mean history was rewritten. Starting over at 1.0.0 would
// collide with the existing release, so stop and say why.
export function assertTagsReachable(lastTag: string, allTags: string[]): void {
  if (!lastTag && allTags.length > 0) {
    throw new Error(
      `release tags exist (${allTags.slice(0, SHOWN_TAGS).join(", ")}...) but none is reachable from HEAD; re-point them onto the rewritten history`,
    );
  }
}

function git(...args: string[]): string {
  return execFileSync("git", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

// Usage: next-version.ts [tag prefix, default v] [path whose commits count, default all]
function main(): void {
  const [prefix = "v", path] = process.argv.slice(2);
  let lastTag = "";
  try {
    lastTag = git("describe", "--tags", "--abbrev=0", "--match", `${prefix}[0-9]*`);
  } catch {
    lastTag = "";
  }
  assertTagsReachable(lastTag, git("tag", "--list", `${prefix}[0-9]*`).split("\n").filter(Boolean));
  const range = lastTag ? [`${lastTag}..HEAD`] : [];
  const log = git("log", "--format=%s%x1f%b%x1e", ...range, ...(path ? ["--", path] : []));
  const commits = log
    .split("\x1e")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [subject = "", body = ""] = entry.split("\x1f");
      return { subject, body };
    });
  const version = nextVersion(lastTag.slice(prefix.length), commits);
  process.stdout.write(version ? `${version}\n` : "");
}

if (import.meta.main) {
  main();
}
