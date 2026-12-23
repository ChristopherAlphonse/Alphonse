#!/usr/bin/env bun
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { block } from "./guard-lib/block.ts";
import { checkFlags } from "./guard-lib/flags.ts";
import { anyMatch, shellGlob } from "./guard-lib/glob.ts";
import { checkPush } from "./guard-lib/git.ts";
import { checkWrite, checkWrites } from "./guard-lib/paths.ts";
import { checkPeers } from "./guard-lib/peers.ts";
import { isRecord, parseRules, rulesFor, type Rules } from "./guard-lib/rules.ts";
import { splitCommands, words } from "./guard-lib/shell.ts";

const SHELL_TOOLS = new Set(["execute_bash", "Bash", "bash", "shell", "Monitor"]);
const POWERSHELL_TOOLS = new Set(["PowerShell", "execute_pwsh"]);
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
const UNCHECKED_REDIRECT_TARGETS = ["/dev/null", "&1", "&2"];
const REDIRECT = />>?\s*("[^"]*"|'[^']*'|[^\s;&|<>()]+)/g;

function checkShell(rules: Rules, startCwd: string, command: string) {
  let cwd = startCwd;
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
    const [verb, target, ...rest] = words(segment);
    const isResolvableCd = verb === "cd" && target && !rest.length && !target.includes("$");
    if (isResolvableCd) {
      cwd = resolve(cwd, target.replace(/^~(?=\/|$)/, homedir()));
    }
    checkPush(segment, cwd);
    checkPeers(segment, cwd);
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
    if (!UNCHECKED_REDIRECT_TARGETS.includes(target)) {
      checkWrite(rules, startCwd, target);
    }
  }
}

function main() {
  const [, , rulesPath = ""] = process.argv;
  const shared = parseRules(JSON.parse(readFileSync(rulesPath, "utf8")));
  const event: unknown = JSON.parse(readFileSync(0, "utf8"));
  if (!isRecord(event)) {
    throw new TypeError("bad event");
  }
  const rules = rulesFor(shared, event["agent_type"]);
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
  } else if (POWERSHELL_TOOLS.has(tool)) {
    block(`a PowerShell command (${tool}), because the guard reads bash syntax only`);
  }
}

try {
  main();
} catch (error) {
  block(`the guard could not read this call (${error instanceof Error ? error.name : "Error"})`); // a crash must not read as "allowed"
}
