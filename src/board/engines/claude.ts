import { obj, parseObj, txt, type Obj } from "../../lib/value.ts";
import { ERROR_TAIL_CHARS, MAX_QUESTION_CHARS, tail, type Driver, type Turn } from "./types.ts";

const USAGE_KEYS = [
  "input_tokens",
  "cache_read_input_tokens",
  "cache_creation_input_tokens",
  "output_tokens",
];
const READ_TOOLS = ["Read", "Grep", "Glob"];
const JOB_COMMANDS = [
  "standing:*",
  "times",
  "act:*",
  "brief:*",
  "note:*",
  "edit:*",
  "create:*",
  "pipeline show",
  "pipeline propose:*",
  "pipeline clear",
];
const GIT_COMMANDS = ["Bash(git add*)", "Bash(git commit*)", "Bash(git push*)"];

function args({ exe, me, system, session, model, effort, review }: Turn): string[] {
  return [
    exe,
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--append-system-prompt",
    system,
    "--strict-mcp-config",
    "--mcp-config",
    '{"mcpServers":{}}',
    "--tools",
    [...READ_TOOLS, "Bash"].join(","),
    "--allowedTools",
    ...JOB_COMMANDS.map((command) => `Bash(${me} ${command})`),
    ...(review ? [] : GIT_COMMANDS),
    ...READ_TOOLS,
    ...(model ? ["--model", model] : []),
    ...(effort ? ["--effort", effort] : []),
    ...(session ? ["--resume", session] : []),
  ];
}

function requestTokens(event: Obj): number {
  const usage = obj(obj(event["message"])["usage"]);
  return USAGE_KEYS.reduce((total, key) => {
    const count = usage[key];
    return total + (typeof count === "number" ? count : 0);
  }, 0);
}

/*
 * The `result` event's usage adds up every request in the turn, so it cannot stand in for the
 * size. A synthetic message, such as an API error, carries zero usage and is skipped.
 */
function lastMainRequestTokens(events: Obj[]): number {
  return events
    .filter((event) => event["type"] === "assistant" && !event["parent_tool_use_id"])
    .map(requestTokens)
    .reduce((last, tokens) => tokens || last, 0);
}

export const claude: Driver = {
  args: (turn) => [args(turn), turn.question.slice(0, MAX_QUESTION_CHARS)],
  parse(done) {
    const events = done.out
      .split("\n")
      .map(parseObj)
      .filter((event) => event !== null);
    const result = events.findLast((event) => event["type"] === "result");
    const parsed = result ?? parseObj(done.out.trim());
    if (!parsed) {
      return { error: tail((done.err || done.out).trim()) || "claude returned nothing" };
    }
    const answer = txt(parsed["result"]);
    if (parsed["is_error"]) {
      return { error: (answer || "claude reported an error").slice(0, ERROR_TAIL_CHARS) };
    }
    const reported = lastMainRequestTokens(events);
    const [answeringModel = ""] = Object.keys(obj(parsed["modelUsage"]));
    return {
      answer,
      session: txt(parsed["session_id"]),
      ...(reported ? { reported } : {}),
      ...(answeringModel ? { model: answeringModel } : {}),
    };
  },
};
