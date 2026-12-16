import { existsSync, readFileSync } from "node:fs";

export type Finding = { severity: string; file: string; text: string; blocks: boolean };

const FINDING =
  /^\s*[-*]\s+\[(?<severity>blocker|major|minor|nit)\]\s+`?(?<file>[^\s`:]+):(?<line>\d+)/i;
const VERIFIED = /VERIFIED \((read|ran)\)/;
const BLOCKING = new Set(["blocker", "major"]);
const BULLET_CHARS = "- ".length;

// `- [blocker] path/file.py:42 what is wrong ... VERIFIED (read)`; only a verified blocker or major blocks.
export function reviewFindings(path: string): Finding[] {
  const out: Finding[] = [];
  for (const line of existsSync(path) ? readFileSync(path, "utf8").split(/\r?\n/) : []) {
    const groups = FINDING.exec(line)?.groups;
    if (!groups) {
      continue;
    }
    const severity = (groups["severity"] ?? "").toLowerCase();
    const verified = VERIFIED.test(line) && !line.includes("[ASSUMPTION]");
    out.push({
      severity,
      file: groups["file"] ?? "",
      text: line.trim().slice(BULLET_CHARS).trim(),
      blocks: BLOCKING.has(severity) && verified,
    });
  }
  return out;
}
