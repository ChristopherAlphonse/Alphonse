import { obj, parseObj, txt } from "../../lib/value.ts";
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

export const claude: Driver = {
  args: (turn) => [args(turn), turn.question.slice(0, MAX_QUESTION_CHARS)],
  parse(done) {
    const result = done.out
      .split("\n")
      .map(parseObj)
      .findLast((event) => event?.["type"] === "result");
    const parsed = result ?? parseObj(done.out.trim());
    if (!parsed) {
      return { error: tail((done.err || done.out).trim()) || "claude returned nothing" };
    }
    const answer = txt(parsed["result"]);
    if (parsed["is_error"]) {
      return { error: (answer || "claude reported an error").slice(0, ERROR_TAIL_CHARS) };
    }
    // claude reports the real size of the last request, so use it over the estimate.
    const usage = obj(parsed["usage"]);
    const reported = USAGE_KEYS.reduce((total, key) => {
      const count = usage[key];
      return total + (typeof count === "number" ? count : 0);
    }, 0);
    // claude reports which model answered; that is how the board can show what "default" means.
    const [model = ""] = Object.keys(obj(parsed["modelUsage"]));
    return { answer, session: txt(parsed["session_id"]), reported, ...(model ? { model } : {}) };
  },
};
