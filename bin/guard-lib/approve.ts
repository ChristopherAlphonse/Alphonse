import { isFolderGit } from "./folder-git.ts";
import { words } from "./shell.ts";

const FD_DUP_OR_DISCARD = /\d*>&\d+-?|\d*>>?\s*\/dev\/null(?=[\s;&|)]|$)/g;
const LITERAL_QUOTED = /"[^"$`\\]*"|'[^']*'/g;
const EXPANSION_OR_REDIRECT = /[\\$`#<>]/;
// An approval skips Claude Code's own prompt, and these reach a folder that prompt would have checked.
const FOLDER_CHANGERS = new Set(["cd", "mkdir"]);

/**
 * The hook output that lets Claude Code run a command without an allow rule, or null to leave the
 * decision to its own rules. Call it only once the guard has accepted every segment.
 *
 * It approves a command that reads git in another folder. No allow rule can do that safely: the
 * `*` in `git -C * status` also matches options such as `-c core.fsmonitor=<script>`.
 */
export function folderReadApproval(command: string, segments: string[]): string | null {
  const unquoted = command.replace(LITERAL_QUOTED, "_").replace(FD_DUP_OR_DISCARD, "");
  const isPlain =
    !EXPANSION_OR_REDIRECT.test(unquoted) &&
    !segments.some((segment) => FOLDER_CHANGERS.has(words(segment)[0] ?? ""));
  if (!isPlain || !segments.some(isFolderGit)) {
    return null;
  }
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "allow",
      permissionDecisionReason: "alphonse policy: only reads git in another folder",
    },
  });
}
