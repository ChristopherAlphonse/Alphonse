import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { JSON_INDENT, formatJson, readJson } from "../../lib/json.ts";
import { type Json, type Obj, arr, isObj, obj, same, strs, uniq } from "../../lib/value.ts";
import { CLAUDE_SETTINGS, ROOT, SETUP_HOOK_MARK, SKILL, die } from "../core/env.ts";
import { out, readText } from "./fs-util.ts";

const PERMISSION_KINDS = ["deny", "ask", "allow", "additionalDirectories"];
const LEGACY_SETUP_HOOK_MARK = SETUP_HOOK_MARK.replace("bun ", "python3 ");

const isAlphonseCommand = (text: Json | undefined): boolean =>
  typeof text === "string" &&
  [
    `${SKILL}-guard.py`,
    `${SKILL}-guard.ts`,
    `${SKILL}-status.py`,
    `${SKILL}-status.ts`,
    SETUP_HOOK_MARK,
    LEGACY_SETUP_HOOK_MARK,
  ].some((marker) => text.includes(marker));

const hookIsOurs = (hook: Json): boolean =>
  arr(obj(hook)["hooks"]).some((entry) => isAlphonseCommand(obj(entry)["command"]));

const json = (value: Json): string => `${formatJson(value, { indent: JSON_INDENT })}\n`;
const readObj = (path: string): Obj => (existsSync(path) ? obj(readJson(path)) : {});

function mergePermissions(existing: Obj, ours: Obj, managed: Obj): [Obj, Obj] {
  const perms: Obj = { ...existing };
  const added: Obj = {};
  for (const kind of PERMISSION_KINDS) {
    const mine = strs(ours[kind]);
    const had = strs(perms[kind]);
    const managedKind = strs(managed[kind]);
    const keep = had.filter((rule) => !managedKind.includes(rule) || mine.includes(rule));
    added[kind] = mine.filter((rule) => !had.includes(rule) || managedKind.includes(rule));
    perms[kind] = [...keep, ...mine.filter((rule) => !keep.includes(rule))];
  }
  return [perms, added];
}

function mergeHooks(existing: Obj, ours: Obj): Obj {
  const hooks: Obj = { ...existing };
  const events = uniq([
    ...Object.keys(ours),
    ...Object.keys(hooks).filter((hookEvent) => Array.isArray(hooks[hookEvent])),
  ]);
  for (const event of events) {
    const foreign = arr(hooks[event]).filter((hook) => !hookIsOurs(hook));
    hooks[event] = [...foreign, ...arr(ours[event])];
    const isEmptyForeignEvent = !arr(hooks[event]).length && !(event in ours);
    if (isEmptyForeignEvent) {
      delete hooks[event];
    }
  }
  return hooks;
}

function mergeClaudeSettings(existing: Obj, ours: Obj, managed: Obj): [Obj, Obj] {
  const result: Obj = { ...existing };
  const [perms, added] = mergePermissions(
    obj(result["permissions"]),
    obj(ours["permissions"]),
    managed,
  );
  result["permissions"] = perms;
  result["hooks"] = mergeHooks(obj(result["hooks"]), obj(ours["hooks"]));
  const isStatusLineOurs =
    !result["statusLine"] || isAlphonseCommand(obj(result["statusLine"])["command"]);
  if (isStatusLineOurs) {
    result["statusLine"] = ours["statusLine"] ?? null;
  }
  return [result, added];
}

function pruneEmptySections(merged: Obj): void {
  if (merged["statusLine"] === null) {
    delete merged["statusLine"];
  }
  for (const [key, subs] of [
    ["permissions", PERMISSION_KINDS],
    ["hooks", ["PreToolUse"]],
  ] as const) {
    const section = obj(merged[key]);
    for (const sub of subs) {
      if (arr(section[sub]).length === 0 && sub in section) {
        delete section[sub];
      }
    }
    if (Object.keys(section).length) {
      merged[key] = section;
    } else {
      delete merged[key];
    }
  }
}

function unmergeSharedSettings(side: string): void {
  const shared = join(ROOT, ".claude", "settings.json");
  const before = readObj(shared);
  if (!arr(obj(before["hooks"])["PreToolUse"]).some(hookIsOurs)) {
    return;
  }
  const none: Obj = {
    permissions: { deny: [], ask: [], allow: [] },
    hooks: { PreToolUse: [] },
    statusLine: null,
  };
  const [merged] = mergeClaudeSettings(before, none, readObj(side));
  pruneEmptySections(merged);
  const backup = join(dirname(shared), "settings.json.alphonse-backup");
  const original = readText(backup);
  const backupMatchesMerged = original !== null && same(readJson(backup), merged);
  writeFileSync(shared, backupMatchesMerged ? original : json(merged));
  if (existsSync(backup)) {
    unlinkSync(backup);
  }
  out("moved the alphonse's rules out of .claude/settings.json into .claude/settings.local.json");
}

function parseExisting(path: string, before: string | null): Obj {
  if (before === null) {
    return {};
  }
  let existing: Json = {};
  try {
    existing = JSON.parse(before);
  } catch {
    die(
      `${path} is not valid JSON, so the ${SKILL} policy cannot be merged into it. Fix the file, then run \`tick setup\`.`,
    );
  }
  if (!isObj(existing)) {
    die(`${path} must hold a JSON object`);
  }
  return existing;
}

export function installClaudeSettings(fragment: Obj): void {
  const path = join(ROOT, CLAUDE_SETTINGS);
  const side = join(ROOT, ".claude", "hooks", `${SKILL}-managed.json`);
  unmergeSharedSettings(side);
  const before = readText(path);
  const [merged, added] = mergeClaudeSettings(parseExisting(path, before), fragment, readObj(side));
  const text = json(merged);
  if (text !== before) {
    mkdirSync(dirname(path), { recursive: true });
    const backup = `${path}.alphonse-backup`;
    if (before !== null && !existsSync(backup)) {
      writeFileSync(backup, before);
    }
    writeFileSync(path, text);
    out(`installed ${CLAUDE_SETTINGS}${before !== null ? " (merged into the existing file)" : ""}`);
  }
  mkdirSync(dirname(side), { recursive: true });
  if (!existsSync(side) || !same(readJson(side), added)) {
    writeFileSync(side, json(added));
  }
}
