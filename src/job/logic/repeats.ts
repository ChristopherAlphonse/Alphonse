import { createHash } from "node:crypto";
import { type Obj, txt } from "../../lib/value.ts";

export const REPEAT_LIMIT = 2;
const SIGNATURE_CHARS = 80;
const FIX_ID_HEX = 8;
const GATE_FAIL = /^FAIL \((?<reasons>.*)\)$/;
const BLOCKED_STATUS = /^\S+ BLOCKED(?:: (?<why>.*))?$/;

export type Repeat = { signature: string; count: number; jobs: string[]; last: string };

/** Drops what changes between two reports of the same failure: paths, numbers, case and spacing. */
export const normalize = (text: string): string =>
  text
    .toLowerCase()
    .replace(/\S*[/\\]\S*/g, "<path>")
    .replace(/\d+(?:\.\d+)?/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, SIGNATURE_CHARS);

// A configured check failing is the project's own code failing, which build fixes in the next round; only harness-level reasons count.
function gateSignatures(detail: string, projectChecks: Set<string>): string[] {
  const reasons = GATE_FAIL.exec(detail)?.groups?.["reasons"] ?? "";
  return reasons
    .split("; ")
    .map((reason) => reason.split(":")[0]?.trim() ?? "")
    .filter((reason) => reason && !projectChecks.has(reason))
    .map((reason) => `gate: ${normalize(reason)}`);
}

function signaturesOf(entry: Obj, projectChecks: Set<string>): string[] {
  const action = txt(entry["action"]);
  const detail = txt(entry["detail"]);
  if (action === "gate") {
    return gateSignatures(detail, projectChecks);
  }
  if (action === "violation") {
    return [`parked: ${normalize(detail.split(":")[0] ?? detail)}`];
  }
  const blocked = action === "status" ? BLOCKED_STATUS.exec(detail) : null;
  if (blocked) {
    return [`blocked: ${normalize(blocked.groups?.["why"] ?? "no reason given")}`];
  }
  return [];
}

export function findRepeats(lines: Obj[], checkNames: string[]): Repeat[] {
  const projectChecks = new Set(checkNames.map((name) => `${name} failed`));
  const seen = new Map<string, Repeat>();
  for (const entry of lines) {
    const jid = txt(entry["job"]);
    for (const signature of signaturesOf(entry, projectChecks)) {
      const repeat = seen.get(signature) ?? { signature, count: 0, jobs: [], last: "" };
      repeat.count++;
      repeat.last = txt(entry["ts"]);
      if (jid && !repeat.jobs.includes(jid)) {
        repeat.jobs.push(jid);
      }
      seen.set(signature, repeat);
    }
  }
  return [...seen.values()]
    .filter((repeat) => repeat.count >= REPEAT_LIMIT)
    .sort(
      (left, right) => right.count - left.count || left.signature.localeCompare(right.signature),
    );
}

export const fixJobId = (signature: string): string =>
  `fix-${createHash("sha256").update(signature).digest("hex").slice(0, FIX_ID_HEX)}`;
