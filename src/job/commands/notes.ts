import { existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { replaceFile } from "../../lib/plain-file.ts";
import { join, resolve, sep } from "node:path";
import { die, need } from "../../lib/errors.ts";
import { transitions } from "../logic/workflow.ts";
import {
  SPEC_FILE,
  STATE,
  audit,
  fileSha,
  jobdir,
  loadJob,
  now,
  saveJob,
  standingRules,
} from "../state.ts";
import { fromChatBar, serialized } from "./shared.ts";

const AUDIT_TEXT_CHARS = 200;

const ACTIVITY_KEPT = 30;

const BRIEF_CHARS = 1000;

const BRIEF_AUDIT_CHARS = 100;

const EDIT_AUDIT_CHARS = 60;

const STANDING_RULE_CHARS = 300;

const FIRST_PRINTABLE = 0x20;

const ASCII_DEL = 0x7f;

const HEX = 16;

const BASE36 = 36;

const RANDOM_FRACTION_PREFIX = "0.";

const HEX_BYTE_DIGITS = 2;

export function cmdNote(jid: string, text: string): void {
  serialized(() => {
    need(text.trim(), "note text is empty");
    const job = loadJob(jid);
    job.activity = [
      ...(job.activity ?? []),
      { ts: now(), text: text.trim().slice(0, AUDIT_TEXT_CHARS) },
    ].slice(-ACTIVITY_KEPT);
    saveJob(job);
    audit("note", jid, text.trim().slice(0, AUDIT_TEXT_CHARS));
  });
}

export function cmdBrief(jid: string, stage: string, text: string): void {
  serialized(() => {
    const job = loadJob(jid);
    need(stage in transitions(job), `no stage ${quoteLiteral(stage)}`);
    const briefs = (job.briefs ??= {});
    const brief = text.trim().slice(0, BRIEF_CHARS);
    if (brief) {
      briefs[stage] = brief;
    } else {
      delete briefs[stage];
    }
    saveJob(job);
    audit("brief", jid, `${stage}: ${brief.slice(0, BRIEF_AUDIT_CHARS)}`);
  });
}

/**
 * Quotes text for an error or audit message so stray whitespace and control characters
 * stay visible. Uses single quotes, or double quotes when the text holds only single
 * quotes; escapes backslashes, `\n`, `\r`, `\t`, and other control characters as `\xNN`.
 * Non-ASCII text is kept as it is.
 *
 * @example
 * quoteLiteral("it's"); // `"it's"`
 */
export function quoteLiteral(text: string): string {
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'";
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === "\\") {
      out += "\\\\";
    } else if (ch === quote) {
      out += `\\${quote}`;
    } else if (ch === "\n") {
      out += "\\n";
    } else if (ch === "\r") {
      out += "\\r";
    } else if (ch === "\t") {
      out += "\\t";
    } else if (code < FIRST_PRINTABLE || code === ASCII_DEL) {
      out += `\\x${code.toString(HEX).padStart(HEX_BYTE_DIGITS, "0")}`;
    } else {
      out += ch;
    }
  }
  return `${quote}${out}${quote}`;
}

const GUARDED_LINE = /^[A-Z]{3,}:.*$/gm;

/** Whether `new` may replace `old`. Lines such as STATUS: READY steer the stage machine, so they may not change. */
export const editAllowed = (oldText: string, newText: string): boolean =>
  JSON.stringify(oldText.match(GUARDED_LINE) ?? []) ===
  JSON.stringify(newText.match(GUARDED_LINE) ?? []);

export function cmdEdit(jid: string, name: string, oldText: string, newText: string): void {
  serialized(() => {
    need(fromChatBar(), "edit is only available from the board's chat bar");
    need(oldText && oldText !== newText, "edit needs the exact old text, and a different new text");
    const job = loadJob(jid);
    const dir = resolve(jobdir(jid));
    const path = resolve(dir, name);
    need(
      path.startsWith(dir + sep) && path.endsWith(".md") && existsSync(path),
      `no job file ${quoteLiteral(name)}`,
    );
    const text = readFileSync(path, "utf8");
    const count = text.split(oldText).length - 1;
    need(count === 1, `old text must appear exactly once in ${name}, found ${count}`);
    const out = text.split(oldText).join(newText);
    need(editAllowed(text, out), "that edit changes a STATUS:-style line, which steers the stages");
    const tmp = join(
      resolve(path, ".."),
      `.edit-${process.pid}-${Math.random().toString(BASE36).slice(RANDOM_FRACTION_PREFIX.length)}`,
    );
    replaceFile(tmp, out);
    renameSync(tmp, path);
    audit(
      "edit",
      jid,
      `${name}: ${quoteLiteral(oldText.slice(0, EDIT_AUDIT_CHARS))} -> ${quoteLiteral(newText.slice(0, EDIT_AUDIT_CHARS))}`,
    );
    if (name === SPEC_FILE && job.approvals.spec) {
      job.approvals.spec_sha = fileSha(path);
      saveJob(job);
    }
  });
}

export function cmdStanding(...args: string[]): void {
  serialized(() => {
    const rules = standingRules();
    if (!args.length) {
      console.log(
        rules.map((rule, idx) => `${idx + 1}. ${rule}`).join("\n") || "no standing rules",
      );
      return;
    }
    need(fromChatBar(), "standing rules change only from the board's chat bar");
    const [op, ...rest] = args;
    let text = rest.join(" ").split(/\s+/).filter(Boolean).join(" ").slice(0, STANDING_RULE_CHARS);
    const ruleNumber = Number(text);
    const isRuleNumber = /^\d+$/.test(text) && ruleNumber >= 1 && ruleNumber <= rules.length;
    if (op === "add" && text) {
      rules.push(text);
    } else if (op === "rm" && isRuleNumber) {
      const [removed = ""] = rules.splice(ruleNumber - 1, 1);
      text = removed;
    } else {
      die("usage: standing | standing add <text> | standing rm <number>");
    }
    mkdirSync(STATE, { recursive: true });
    replaceFile(join(STATE, "standing.md"), rules.map((rule) => `- ${rule}\n`).join(""));
    audit(`standing-${op}`, "", text.slice(0, AUDIT_TEXT_CHARS));
    console.log(`standing rules now: ${rules.length}`);
  });
}
