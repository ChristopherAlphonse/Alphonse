#!/usr/bin/env bun
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { folderReadApproval } from "./guard-lib/approve.ts";
import { block } from "./guard-lib/block.ts";
import { checkFlags } from "./guard-lib/flags.ts";
import { FOLDER_RULE, isFolderGit, plainFolderRead } from "./guard-lib/folder-git.ts";
import { anyMatch, shellGlob } from "./guard-lib/glob.ts";
import { checkPush } from "./guard-lib/git.ts";
import { insteadOf } from "./guard-lib/instead.ts";
import { checkWrite, checkWrites } from "./guard-lib/paths.ts";
import { checkPeers } from "./guard-lib/peers.ts";
import { isRecord, parseRules, rulesFor, type Rules } from "./guard-lib/rules.ts";
import { canTrackQuotes, maskQuotedRedirects, splitCommands, words } from "./guard-lib/shell.ts";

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
const LEADING_CD = /^\s*cd\s+[^;&|\n]+&&/;
const REDIRECT = />>?\s*("[^"]*"|'[^']*'|[^\s;&|<>()]+)/g;

const aboutPlainCommands = (patterns: string[]) =>
  patterns.filter((pattern) => !pattern.startsWith(FOLDER_RULE));

function refusalOf(rules: Rules, text: string, shown = text): string | null {
  if (anyMatch(aboutPlainCommands(rules.deny), text, shellGlob)) {
    return `\`${shown}\` is denied`;
  }
  if (anyMatch(aboutPlainCommands(rules.ask), text, shellGlob)) {
    return `\`${shown}\` needs a human`;
  }
  return null;
}

function segmentRefusal(rules: Rules, segment: string): string | null {
  const plain = isFolderGit(segment) ? plainFolderRead(segment) : segment;
  if (plain === null) {
    return `\`${segment}\` is denied`;
  }
  const isAllowed = anyMatch(rules.allow, plain, shellGlob);
  return (
    refusalOf(rules, plain, segment) ??
    (isAllowed ? null : `\`${segment}\` is not on the allow list`)
  );
}

function checkRules(rules: Rules, command: string, segments: string[]) {
  const refused = [...new Set(segments)].flatMap((segment) => {
    const why = segmentRefusal(rules, segment);
    if (!why) {
      return [];
    }
    const instead = insteadOf(segment);
    return [instead ? `${why} (${instead})` : why];
  });
  const wholeCommand = refusalOf(rules, command.trim());
  if (refused.length) {
    block(refused.join("; "));
  }
  if (wholeCommand) {
    block(wholeCommand);
  }
}

function cdTarget(segment: string, cwd: string): string | null {
  const [verb, target, ...rest] = words(segment);
  const isResolvable = verb === "cd" && target && !rest.length && !target.includes("$");
  return isResolvable ? resolve(cwd, target.replace(/^~(?=\/|$)/, homedir())) : null;
}

function certainCwd(command: string, firstSegment: string, startCwd: string): string {
  const target = LEADING_CD.test(command) ? cdTarget(firstSegment, startCwd) : null;
  return target && existsSync(target) ? target : startCwd;
}

function redirectTargets(text: string): string[] {
  return [...text.matchAll(REDIRECT)].map(([, target = ""]) =>
    target.replace(/^["']+|["']+$/g, ""),
  );
}

function writtenPaths(segment: string, redirectText: string): string[] {
  const [verb, ...args] = words(segment);
  const folders = verb === "mkdir" ? args.filter((arg) => !arg.startsWith("-")) : [];
  return [...redirectTargets(redirectText), ...folders].filter(
    (target) => !UNCHECKED_REDIRECT_TARGETS.includes(target),
  );
}

function checkResolvable(target: string) {
  if (/[$`]/.test(target)) {
    block(`a write to ${target}, which the guard cannot resolve`);
  }
}

function checkShell(rules: Rules, startCwd: string, command: string) {
  const text = command.replace(FD_DUP, "");
  const segments = splitCommands(text);
  const [firstSegment] = segments;
  if (firstSegment === undefined) {
    block("an empty command");
  }
  checkRules(rules, command, segments);
  const visible = canTrackQuotes(text) ? maskQuotedRedirects : (raw: string) => raw;
  for (const target of redirectTargets(visible(text))) {
    checkResolvable(target);
  }
  const base = certainCwd(command, firstSegment, startCwd);
  let cwd = startCwd;
  for (const segment of segments) {
    cwd = cdTarget(segment, cwd) ?? cwd;
    checkPush(segment, cwd);
    checkPeers(segment, cwd);
    checkFlags(plainFolderRead(segment) ?? segment);
    for (const target of writtenPaths(segment, visible(segment))) {
      checkResolvable(target);
      for (const folder of new Set([base, cwd])) {
        checkWrite(rules, folder, target);
      }
    }
  }
  const approval = rules.approves_folder_reads ? folderReadApproval(command, segments) : null;
  if (approval) {
    console.log(approval);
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
