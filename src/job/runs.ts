import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { now } from "../lib/time.ts";
import { arr, obj, parseObj, txt, type Obj } from "../lib/value.ts";
import { STATE } from "./state.ts";

export const RUNS_DIR = join(STATE, "runs");
const KEEP_RUNS = 200;
const LIST_RUNS = 60;
const MAX_EVENTS = 3000;
const MAX_BODY = 6000;
const SESSION_TAIL = 6;
const RUN_ID = /^[0-9TZ-]+-\d+$/;

export type RunLabel = { source: string; harness: string; job?: string; stage?: string };
export type Tokens = { input: number; cacheRead: number; cacheWrite: number; output: number };
export type RunEvent = { agent: string; kind: string; title: string; body: string };
export type RunSummary = RunLabel & {
  id: string;
  start: string;
  end: string;
  exit: number | null;
  live: boolean;
  model: string;
  tokens: Tokens | null;
  agents: Record<string, string>;
};

export function openRun(label: RunLabel, pid: number): string {
  mkdirSync(RUNS_DIR, { recursive: true });
  const old = readdirSync(RUNS_DIR).toSorted().slice(0, -KEEP_RUNS);
  for (const name of old) {
    rmSync(join(RUNS_DIR, name), { force: true });
  }
  const start = now();
  const path = join(RUNS_DIR, `${start.replaceAll(":", "-")}-${pid}.jsonl`);
  writeFileSync(path, `${JSON.stringify({ alphonse: "run", ...label, pid, start })}\n`);
  return path;
}

export function closeRun(path: string, exit: number): void {
  appendFileSync(path, `\n${JSON.stringify({ alphonse: "end", exit, end: now() })}\n`);
}

const num = (value: unknown): number => (typeof value === "number" ? value : 0);
const clip = (text: string): string =>
  text.length > MAX_BODY
    ? `${text.slice(0, MAX_BODY)}\n… ${text.length - MAX_BODY} more chars`
    : text;
const show = (value: unknown): string =>
  clip(typeof value === "string" ? value : JSON.stringify(value ?? null, null, 2));

function textOf(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  return arr(content)
    .map((part) => txt(obj(part)["text"] ?? obj(obj(part)["content"])["text"]))
    .join("\n");
}

type Reader = {
  events: RunEvent[];
  agents: Record<string, string>;
  tokens: Tokens | null;
  model: string;
  final: string;
};

function addTokens(
  reader: Reader,
  input: number,
  cacheRead: number,
  cacheWrite: number,
  output: number,
): void {
  const total = reader.tokens ?? { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  reader.tokens = {
    input: total.input + input,
    cacheRead: total.cacheRead + cacheRead,
    cacheWrite: total.cacheWrite + cacheWrite,
    output: total.output + output,
  };
}

/** claude -p --output-format stream-json --verbose: subagent events carry the Agent tool call's id. */
function claudeReader(): (event: Obj, reader: Reader) => void {
  const counted = new Set<string>();
  let reported = false;
  return (event, reader) => {
    const agent = txt(event["parent_tool_use_id"]) || "main";
    const message = obj(event["message"]);
    if (event["type"] === "system" && event["subtype"] === "init" && !reader.model) {
      reader.model = txt(event["model"]);
    }
    if (event["type"] === "assistant") {
      const id = txt(message["id"]);
      const usage = obj(message["usage"]);
      // One API message arrives once per content block, each carrying the same usage.
      if (!reported && id && !counted.has(id)) {
        counted.add(id);
        addTokens(
          reader,
          num(usage["input_tokens"]),
          num(usage["cache_read_input_tokens"]),
          num(usage["cache_creation_input_tokens"]),
          num(usage["output_tokens"]),
        );
      }
      for (const part of arr(message["content"]).map(obj)) {
        if (part["type"] === "text") {
          reader.events.push({ agent, kind: "text", title: "", body: clip(txt(part["text"])) });
        } else if (part["type"] === "tool_use") {
          const input = obj(part["input"]);
          if (part["name"] === "Agent" || part["name"] === "Task") {
            reader.agents[txt(part["id"])] =
              txt(input["description"]) || txt(input["subagent_type"]) || "subagent";
          }
          reader.events.push({ agent, kind: "tool", title: txt(part["name"]), body: show(input) });
        }
      }
    }
    if (event["type"] === "user") {
      for (const part of arr(message["content"]).map(obj)) {
        if (part["type"] === "tool_result") {
          reader.events.push({
            agent,
            kind: part["is_error"] ? "error" : "result",
            title: "",
            body: clip(textOf(part["content"])),
          });
        }
      }
    }
    if (event["type"] === "result") {
      // Stream usage holds early output counts; modelUsage is the run's real total, subagents included.
      const models = Object.values(obj(event["modelUsage"])).map(obj);
      if (models.length) {
        reported = true;
        reader.tokens = null;
        for (const used of models) {
          addTokens(
            reader,
            num(used["inputTokens"]),
            num(used["cacheReadInputTokens"]),
            num(used["cacheCreationInputTokens"]),
            num(used["outputTokens"]),
          );
        }
      }
      reader.final = txt(event["result"]);
      if (event["is_error"]) {
        reader.events.push({
          agent: "main",
          kind: "error",
          title: txt(event["subtype"]),
          body: clip(reader.final),
        });
      }
    }
  };
}

/** opencode run --format json: tokens arrive per step; another session id is a subagent's. */
function opencodeReader(): (event: Obj, reader: Reader) => void {
  let main = "";
  return (event, reader) => {
    const part = obj(event["part"]);
    const session = txt(event["sessionID"]);
    main ||= session;
    const agent = session && session !== main ? session : "main";
    if (agent !== "main") {
      reader.agents[agent] ??= `session ${session.slice(-SESSION_TAIL)}`;
    }
    if (event["type"] === "text") {
      reader.final = txt(part["text"]);
      reader.events.push({ agent, kind: "text", title: "", body: clip(reader.final) });
    } else if (event["type"] === "tool_use") {
      const state = obj(part["state"]);
      reader.events.push({
        agent,
        kind: "tool",
        title: txt(part["tool"]),
        body: show(state["input"]),
      });
      reader.events.push({
        agent,
        kind: state["status"] === "error" ? "error" : "result",
        title: "",
        body: show(state["output"] ?? state["error"]),
      });
    } else if (event["type"] === "step_finish") {
      const tokens = obj(part["tokens"]);
      const cache = obj(tokens["cache"]);
      addTokens(
        reader,
        num(tokens["input"]),
        num(cache["read"]),
        num(cache["write"]),
        num(tokens["output"]) + num(tokens["reasoning"]),
      );
    } else if (event["type"] === "error") {
      reader.events.push({ agent, kind: "error", title: "", body: show(event["error"] ?? event) });
    }
  };
}

/** kiro-cli --output-format stream-json speaks ACP session updates; it reports credits, not tokens. */
function kiroReader(): (event: Obj, reader: Reader) => void {
  return (event, reader) => {
    const data = obj(event["data"]);
    const update = obj(data["update"]);
    const kind = update["sessionUpdate"];
    const last = reader.events.at(-1);
    if (kind === "agent_message_chunk") {
      const chunk = textOf([update["content"]]);
      if (last?.kind === "text") {
        last.body = clip(last.body + chunk);
      } else {
        reader.events.push({ agent: "main", kind: "text", title: "", body: chunk });
      }
    } else if (kind === "tool_call") {
      reader.events.push({
        agent: "main",
        kind: "tool",
        title: txt(update["title"] ?? update["kind"]),
        body: show(update["rawInput"] ?? ""),
      });
    } else if (
      kind === "tool_call_update" &&
      (update["status"] === "completed" || update["status"] === "failed")
    ) {
      reader.events.push({
        agent: "main",
        kind: update["status"] === "failed" ? "error" : "result",
        title: "",
        body: clip(textOf(update["content"]) || show(update["rawOutput"] ?? "")),
      });
    } else if (event["type"] === "runFinished") {
      reader.final = txt(data["finalText"]);
    } else if (event["type"] === "runError") {
      reader.events.push({
        agent: "main",
        kind: "error",
        title: txt(data["stage"]),
        body: clip(txt(data["message"])),
      });
    }
  };
}

const READERS: Record<string, () => (event: Obj, reader: Reader) => void> = {
  claude: claudeReader,
  opencode: opencodeReader,
  kiro: kiroReader,
};

function alive(pid: unknown): boolean {
  try {
    process.kill(num(pid), 0);
    return true;
  } catch {
    return false;
  }
}

function readRun(id: string): (RunSummary & { events: RunEvent[]; final: string }) | null {
  const path = join(RUNS_DIR, `${id}.jsonl`);
  if (!RUN_ID.test(id) || !existsSync(path)) {
    return null;
  }
  const [head = "", ...lines] = readFileSync(path, "utf8").split("\n");
  const meta = parseObj(head) ?? {};
  const harness = txt(meta["harness"]);
  const read = READERS[harness]?.() ?? null;
  const reader: Reader = { events: [], agents: {}, tokens: null, model: "", final: "" };
  let end: Obj = {};
  for (const line of lines) {
    if (!line.trim()) {
      continue;
    }
    const event = parseObj(line);
    if (event?.["alphonse"] === "end") {
      end = event;
    } else if (event && read) {
      read(event, reader);
    } else {
      // Plain text: a custom stage_command or a CLI run without JSON output.
      reader.final = reader.final ? `${reader.final}\n${line}` : line;
      reader.events.push({ agent: "main", kind: "text", title: "", body: clip(line) });
    }
  }
  return {
    id,
    source: txt(meta["source"]),
    harness,
    job: txt(meta["job"]),
    stage: txt(meta["stage"]),
    start: txt(meta["start"]),
    end: txt(end["end"]),
    exit: typeof end["exit"] === "number" ? end["exit"] : null,
    live: !("end" in end) && alive(meta["pid"]),
    model: reader.model,
    tokens: reader.tokens,
    agents: reader.agents,
    events: reader.events.slice(-MAX_EVENTS),
    final: reader.final,
  };
}

export function runFinalText(path: string): string {
  const id =
    path
      .split("/")
      .at(-1)
      ?.replace(/\.jsonl$/, "") ?? "";
  return readRun(id)?.final ?? "";
}

export function listRuns(): RunSummary[] {
  if (!existsSync(RUNS_DIR)) {
    return [];
  }
  return readdirSync(RUNS_DIR)
    .filter((name) => name.endsWith(".jsonl"))
    .toSorted()
    .slice(-LIST_RUNS)
    .toReversed()
    .flatMap((name) => {
      const run = readRun(name.slice(0, -".jsonl".length));
      if (!run) {
        return [];
      }
      const { events: _events, final: _final, ...summary } = run;
      return [summary];
    });
}

export function runDetail(id: string): (RunSummary & { events: RunEvent[] }) | null {
  const run = readRun(id);
  if (!run) {
    return null;
  }
  const { final: _final, ...detail } = run;
  return detail;
}
