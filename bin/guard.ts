#!/usr/bin/env bun
import { readFileSync } from "node:fs";
import { block } from "./guard-lib/block.ts";
import { checkFlags } from "./guard-lib/flags.ts";
import { anyMatch, shellGlob } from "./guard-lib/glob.ts";
import { checkPush } from "./guard-lib/git.ts";
import { checkWrite, checkWrites } from "./guard-lib/paths.ts";
import { isRecord, parseRules, type Rules } from "./guard-lib/rules.ts";
import { splitCommands } from "./guard-lib/shell.ts";

const SHELL_TOOLS = new Set(["execute_bash", "Bash", "bash", "shell"]);
const WRITE_TOOLS = new Set([
  "fs_write",
  "fs_append",
  "str_replace",
  "delete_file",
  "Write",
  "Edit",
  "MultiEdit",
  "NotebookEdit",
  "write",
  "edit",
  "multiedit",
  "patch",
]);
const FD_DUP = /\d*>&\d+-?/g; // `2>&1` is not a second command
const REDIRECT = />>?\s*("[^"]*"|'[^']*'|[^\s;&|<>()]+)/g;

function checkShell(rules: Rules, cwd: string, command: string) {
  const segments = splitCommands(command.replace(FD_DUP, ""));
  if (!segments.length) {
    block("an empty command");
  }
  for (const text of [command.trim(), ...segments]) {
    if (anyMatch(rules.deny, text, shellGlob)) {
      block(`\`${text}\` is denied`);
    }
    if (anyMatch(rules.ask, text, shellGlob)) {
      block(`\`${text}\` needs a human`);
    }
  }
  for (const segment of segments) {
    checkPush(segment, cwd);
    checkFlags(segment);
    if (!anyMatch(rules.allow, segment, shellGlob)) {
      block(`\`${segment}\` is not on the allow list`);
    }
  }
  for (const match of command.matchAll(REDIRECT)) {
    const [, redirectTarget = ""] = match;
    const target = redirectTarget.replace(/^["']+|["']+$/g, "");
    if (target.includes("$")) {
      block(`a redirect to ${target}, which the guard cannot resolve`);
    }
    if (!["/dev/null", "&1", "&2"].includes(target)) {
      checkWrite(rules, cwd, target);
    }
  }
}

function main() {
  const [, , rulesPath = ""] = process.argv;
  const rules = parseRules(JSON.parse(readFileSync(rulesPath, "utf8")));
  const event: unknown = JSON.parse(readFileSync(0, "utf8"));
  if (!isRecord(event)) {
    throw new TypeError("bad event");
  }
  const tool = event["tool_name"];
  const args = event["tool_input"];
  const eventCwd = event["cwd"];
  if (typeof tool !== "string" || !isRecord(args)) {
    throw new TypeError("bad event");
  }
  if (eventCwd != null && typeof eventCwd !== "string") {
    throw new TypeError("bad event");
  }
  const cwd = eventCwd || process.cwd();
  if (WRITE_TOOLS.has(tool)) {
    checkWrites(rules, cwd, args);
  } else if (SHELL_TOOLS.has(tool)) {
    const command = args["command"];
    if (typeof command !== "string") {
      throw new TypeError("no command");
    }
    checkShell(rules, cwd, command);
  }
}

try {
  main();
} catch (error) {
  block(`the guard could not read this call (${error instanceof Error ? error.name : "Error"})`); // a crash must not read as "allowed"
}
