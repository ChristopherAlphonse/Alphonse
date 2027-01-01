import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { appendToFile, replaceFile } from "../lib/plain-file.ts";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { EXIT } from "../lib/errors.ts";
import { now } from "../lib/time.ts";
import { arr, obj, parseObj, txt, type Obj } from "../lib/value.ts";
import {
  currentSession,
  dropEmptySessions,
  forgetRuns,
  recordRun,
  sessionRunIds,
} from "./sessions.ts";
import { type Outcome, outcomeOf, saveUsage, settledRunIds, usageOf } from "./usage.ts";
import { ROOT, STATE } from "./state.ts";

/** @lintignore the runs test imports it inside a subprocess source string, which knip cannot see */
export const RUNS_DIR = join(STATE, "runs");
const KEEP_RUNS = 200;
const LIST_RUNS = 60;
const MAX_EVENTS = 3000;
const MAX_BODY = 6000;
const SESSION_TAIL = 6;
const RUN_ID = /^[0-9TZ-]+-\d+$/;
const TASK_ID = /^[a-z0-9]+$/;
const JSON_INDENT = 2;
const PROBE_SIGNAL = 0;

export type RunLabel = { source: string; harness: string; job?: string; stage?: string };
type Tokens = { input: number; cacheRead: number; cacheWrite: number; output: number };
/** `ref` ties a tool call to its result, so the board can show them as one row. */
export type RunEvent = { agent: string; kind: string; title: string; body: string; ref?: string };
const withRef = (event: RunEvent, ref: unknown): RunEvent =>
  txt(ref) ? { ...event, ref: txt(ref) } : event;
type Agent = { label: string; status: "live" | "done" | "failed"; tokens: Tokens | null };
export type ToolMix = Record<string, number>[];
export type RunSummary = RunLabel & {
  id: string;
  start: string;
  end: string;
  exit: number | null;
  live: boolean;
  model: string;
  tokens: Tokens | null;
  credits: number | null;
  /** US dollars as the CLI itself reports them, or null when it reports none. */
  cost: number | null;
  /** The part of `cost` that subagents spent, or null when the stream does not separate it. */
  subCost: number | null;
  /** Null while the run is live. */
  outcome: Outcome | null;
  agents: Record<string, Agent>;
  /** Requests the main agent made, or null when the stream showed none. */
  requests: number | null;
  /** Everything the main agent's first and largest request read: input, cache reads and cache writes. */
  firstContext: number | null;
  peakContext: number | null;
  /** The main agent's compactions, or null when the stream cannot show them. */
  compactions: number | null;
  /** Subagent compactions the stream showed. Null for none seen, which does not prove there were none. */
  subCompactions: number | null;
  toolMix: ToolMix;
};

const runIdOf = (name: string): string => name.replace(/\.jsonl$/, "");

export function openRun(label: RunLabel, pid: number): string {
  mkdirSync(RUNS_DIR, { recursive: true });
  const old = readdirSync(RUNS_DIR).toSorted().slice(0, -KEEP_RUNS);
  settleRuns(old);
  for (const name of old) {
    rmSync(join(RUNS_DIR, name), { force: true });
  }
  forgetRuns(old.map(runIdOf));
  const start = now();
  const id = `${start.replaceAll(":", "-")}-${pid}`;
  const path = join(RUNS_DIR, `${id}.jsonl`);
  // cwd names the folder claude keeps subagent transcripts in.
  replaceFile(path, `${JSON.stringify({ alphonse: "run", ...label, pid, start, cwd: ROOT })}\n`);
  recordRun(id, label.job ?? "");
  return path;
}

function endRun(path: string, ending: { exit: number } | { outcome: Outcome }): void {
  appendToFile(path, `\n${JSON.stringify({ alphonse: "end", ...ending, end: now() })}\n`);
  settleRuns([basename(path)]);
}

/** Ends a run's log with its exit code and saves what it used. */
export const closeRun = (path: string, exit: number): void => endRun(path, { exit });

/**
 * Ends the log of a run that was stopped before its CLI finished, and saves what it used so far as
 * `interrupted`. Call it once the agent's processes are gone, in place of {@link closeRun}.
 */
export const interruptRun = (path: string): void => endRun(path, { outcome: "interrupted" });

const num = (value: unknown): number => (typeof value === "number" ? value : 0);
const MAIN = "main";
const clip = (text: string): string =>
  text.length > MAX_BODY
    ? `${text.slice(0, MAX_BODY)}\n… ${text.length - MAX_BODY} more chars`
    : text;
const show = (value: unknown): string =>
  clip(typeof value === "string" ? value : JSON.stringify(value ?? null, null, JSON_INDENT));

function textOf(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  return arr(content)
    .map((part) => txt(obj(part)["text"] ?? obj(obj(part)["content"])["text"]))
    .join("\n");
}

type ReadEvent = (event: Obj, reader: Reader) => void;
type HarnessParser = {
  read: ReadEvent;
  showsCompactions: boolean;
  mergeSubagents?: (reader: Reader, cwd: string) => void;
};

type Reader = {
  events: RunEvent[];
  agents: Record<string, Agent>;
  /** Every agent's stream usage; a reported total replaces it. */
  streamed: Tokens | null;
  reported: Tokens | null;
  credits: number | null;
  cost: number | null;
  subCost: number | null;
  /** What each of the main agent's requests read, in order. */
  contexts: number[];
  model: string;
  final: string;
  session: string;
  tasks: Map<string, string>;
};

function plus(total: Tokens | null, add: Tokens): Tokens {
  const base = total ?? { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  return {
    input: base.input + add.input,
    cacheRead: base.cacheRead + add.cacheRead,
    cacheWrite: base.cacheWrite + add.cacheWrite,
    output: base.output + add.output,
  };
}

function agentOf(reader: Reader, id: string, label = "subagent"): Agent {
  reader.agents[id] ??= { label, status: "live", tokens: null };
  return reader.agents[id];
}

function countTokens(reader: Reader, agent: string, add: Tokens): void {
  reader.streamed = plus(reader.streamed, add);
  if (agent !== MAIN) {
    const sub = agentOf(reader, agent);
    sub.tokens = plus(sub.tokens, add);
    return;
  }
  const context = add.input + add.cacheRead + add.cacheWrite;
  // A CLI writes its own error notices as messages with no usage; they are not requests.
  if (context) {
    reader.contexts.push(context);
  }
}

const TASK_STATUS: Record<string, Agent["status"]> = {
  completed: "done",
  failed: "failed",
  killed: "failed",
  stopped: "failed",
};

function claudeStatus(event: Obj, reader: Reader): void {
  const task = txt(event["task_id"]);
  // Background shell tasks report through the same events; only agent tasks are subagents.
  const agentTaskStarted =
    event["subtype"] === "task_started" &&
    txt(event["task_type"] ?? "local_agent").endsWith("agent");
  if (agentTaskStarted) {
    const tool = txt(event["tool_use_id"]);
    reader.tasks.set(task, tool);
    agentOf(reader, tool, txt(event["description"]) || "subagent");
    return;
  }
  const tool = txt(event["tool_use_id"]) || reader.tasks.get(task) || "";
  const status = TASK_STATUS[txt(event["status"] ?? obj(event["patch"])["status"])];
  const agent = reader.agents[tool];
  if (agent && status) {
    agent.status = status;
  }
}

function claudeSystem(event: Obj, agent: string, reader: Reader): void {
  if (event["subtype"] === "init") {
    reader.model ||= txt(event["model"]);
    reader.session ||= txt(event["session_id"]);
  } else if (txt(event["subtype"]).startsWith("task_")) {
    claudeStatus(event, reader);
  } else if (event["subtype"] === "compact_boundary") {
    const meta = obj(event["compact_metadata"]);
    reader.events.push({
      agent,
      kind: "compact",
      title: txt(meta["trigger"]),
      body: `${num(meta["pre_tokens"])} → ${num(meta["post_tokens"])} tokens`,
    });
  } else if (event["compact_result"] === "failed") {
    reader.events.push({
      agent,
      kind: "error",
      title: "compaction failed",
      body: txt(event["compact_error"]),
    });
  }
}

/** claude -p --output-format stream-json --verbose: subagent events carry the Agent tool call's id. */
function claudeReader(): ReadEvent {
  const counted = new Set<string>();
  return (event, reader) => {
    const agent = txt(event["parent_tool_use_id"]) || MAIN;
    const message = obj(event["message"]);
    if (event["type"] === "system") {
      claudeSystem(event, agent, reader);
    }
    if (event["type"] === "assistant") {
      const id = txt(message["id"]);
      const usage = obj(message["usage"]);
      // One API message arrives once per content block, each carrying the same usage.
      if (id && !counted.has(id)) {
        counted.add(id);
        countTokens(reader, agent, {
          input: num(usage["input_tokens"]),
          cacheRead: num(usage["cache_read_input_tokens"]),
          cacheWrite: num(usage["cache_creation_input_tokens"]),
          output: num(usage["output_tokens"]),
        });
      }
      for (const part of arr(message["content"]).map(obj)) {
        if (part["type"] === "text") {
          reader.events.push({ agent, kind: "text", title: "", body: clip(txt(part["text"])) });
        } else if (part["type"] === "tool_use") {
          const input = obj(part["input"]);
          if (part["name"] === "Agent" || part["name"] === "Task") {
            agentOf(reader, txt(part["id"])).label =
              txt(input["description"]) || txt(input["subagent_type"]) || "subagent";
          }
          reader.events.push(
            withRef(
              { agent, kind: "tool", title: txt(part["name"]), body: show(input) },
              part["id"],
            ),
          );
        }
      }
    }
    if (event["type"] === "user") {
      for (const part of arr(message["content"]).map(obj)) {
        if (part["type"] === "tool_result") {
          reader.events.push(
            withRef(
              {
                agent,
                kind: part["is_error"] ? "error" : "result",
                title: "",
                body: clip(textOf(part["content"])),
              },
              part["tool_use_id"],
            ),
          );
        }
      }
    }
    if (event["type"] === "result") {
      // Stream usage holds early output counts; modelUsage is the run's real total, subagents included.
      const models = Object.values(obj(event["modelUsage"])).map(obj);
      if (models.length) {
        reader.reported = models.reduce<Tokens | null>(
          (total, used) =>
            plus(total, {
              input: num(used["inputTokens"]),
              cacheRead: num(used["cacheReadInputTokens"]),
              cacheWrite: num(used["cacheCreationInputTokens"]),
              output: num(used["outputTokens"]),
            }),
          null,
        );
      }
      const cost = event["total_cost_usd"];
      reader.cost = typeof cost === "number" ? cost : reader.cost;
      reader.final = txt(event["result"]);
      if (event["is_error"]) {
        reader.events.push({
          agent: MAIN,
          kind: "error",
          title: txt(event["subtype"]),
          body: clip(reader.final),
        });
      }
    }
  };
}

const claudeHome = (): string => process.env["CLAUDE_CONFIG_DIR"] || join(homedir(), ".claude");

/**
 * claude does not always stream a subagent's own steps; it keeps them in
 * <config>/projects/<cwd, every non-alphanumeric as "-">/<session>/subagents/agent-<task>.jsonl.
 */
function mergeClaudeSubagents(reader: Reader, cwd: string, read: ReadEvent): void {
  const dir = join(
    claudeHome(),
    "projects",
    cwd.replace(/[^A-Za-z0-9]/g, "-"),
    reader.session,
    "subagents",
  );
  for (const [task, tool] of reader.tasks) {
    const file = join(dir, `agent-${task}.jsonl`);
    const streamed = reader.events.some((event) => event.agent === tool);
    const needsTranscript = reader.session && TASK_ID.test(task) && !streamed && existsSync(file);
    if (!needsTranscript) {
      continue;
    }
    for (const line of readFileSync(file, "utf8").split("\n")) {
      const event = parseObj(line);
      if (event && (event["type"] === "assistant" || event["type"] === "user")) {
        read({ ...event, parent_tool_use_id: tool }, reader);
      }
    }
  }
}

/**
 * Tells the main agent's `opencode run --format json` events from a subagent's: the first session
 * id in a stream is the main agent's. Make a new one for each stream.
 */
export function opencodeSessions(): (event: Obj) => { session: string; isMain: boolean } {
  let main = "";
  return (event) => {
    const session = txt(event["sessionID"]);
    main ||= session;
    return { session, isMain: !session || session === main };
  };
}

/** The tokens one OpenCode `step_finish` event reports; reasoning counts as output. */
export function opencodeStepTokens(event: Obj): Tokens {
  const tokens = obj(obj(event["part"])["tokens"]);
  const cache = obj(tokens["cache"]);
  return {
    input: num(tokens["input"]),
    cacheRead: num(cache["read"]),
    cacheWrite: num(cache["write"]),
    output: num(tokens["output"]) + num(tokens["reasoning"]),
  };
}

/** opencode run --format json: tokens arrive per step; another session id is a subagent's. */
function opencodeReader(): ReadEvent {
  const sessionOf = opencodeSessions();
  return (event, reader) => {
    const part = obj(event["part"]);
    const { session, isMain } = sessionOf(event);
    const agent = isMain ? MAIN : session;
    if (agent !== MAIN) {
      agentOf(reader, agent, `session ${session.slice(-SESSION_TAIL)}`);
    }
    if (event["type"] === "text") {
      const text = txt(part["text"]);
      if (agent === MAIN) {
        reader.final = text;
      }
      reader.events.push({ agent, kind: "text", title: "", body: clip(text) });
    } else if (event["type"] === "tool_use") {
      const state = obj(part["state"]);
      // A subagent runs in the background; only its session id streams, not its steps.
      const metadata = obj(state["metadata"]);
      const nested = obj(metadata["metadata"]);
      const child = txt(metadata["sessionID"] ?? nested["sessionID"]);
      const status = TASK_STATUS[txt(metadata["status"] ?? nested["status"])];
      if (child) {
        const subagent = agentOf(
          reader,
          child,
          txt(obj(state["input"])["description"]) || "subagent",
        );
        if (status) {
          subagent.status = status;
        }
      }
      const ref = part["callID"] ?? part["id"];
      reader.events.push(
        withRef({ agent, kind: "tool", title: txt(part["tool"]), body: show(state["input"]) }, ref),
        withRef(
          {
            agent,
            kind: state["status"] === "error" ? "error" : "result",
            title: "",
            body: show(state["output"] ?? state["error"]),
          },
          ref,
        ),
      );
    } else if (event["type"] === "step_finish") {
      const cost = part["cost"];
      if (typeof cost === "number") {
        reader.cost = (reader.cost ?? 0) + cost;
        reader.subCost = isMain ? reader.subCost : (reader.subCost ?? 0) + cost;
      }
      countTokens(reader, agent, opencodeStepTokens(event));
    } else if (event["type"] === "error") {
      reader.events.push({ agent, kind: "error", title: "", body: show(event["error"] ?? event) });
    }
  };
}

const COMPACTION_ENDS: Record<string, (update: Obj) => RunEvent> = {
  completed: (update) => ({
    agent: MAIN,
    kind: "compact",
    title: "",
    body: txt(update["compactionId"]),
  }),
  failed: (update) => ({
    agent: MAIN,
    kind: "error",
    title: "compaction failed",
    body: clip(txt(update["error"]) || show(update["error"] ?? "")),
  }),
};

function kiroCompaction(update: Obj, reader: Reader): void {
  const ended = COMPACTION_ENDS[txt(update["status"])];
  if (ended) {
    reader.events.push(ended(update));
  }
}

/** kiro-cli --output-format stream-json speaks ACP session updates; it reports credits, not tokens. */
function kiroReader(): ReadEvent {
  return (event, reader) => {
    const data = obj(event["data"]);
    const update = obj(data["update"]);
    const kind = update["sessionUpdate"];
    const last = reader.events.at(-1);
    const toolCallFinished =
      kind === "tool_call_update" &&
      (update["status"] === "completed" || update["status"] === "failed");
    if (kind === "agent_message_chunk") {
      const chunk = textOf([update["content"]]);
      if (last?.kind === "text") {
        last.body = clip(last.body + chunk);
      } else {
        reader.events.push({ agent: MAIN, kind: "text", title: "", body: chunk });
      }
    } else if (kind === "tool_call") {
      reader.events.push(
        withRef(
          {
            agent: MAIN,
            kind: "tool",
            title: txt(update["title"] ?? update["kind"]),
            body: show(update["rawInput"] ?? ""),
          },
          update["toolCallId"],
        ),
      );
    } else if (toolCallFinished) {
      reader.events.push(
        withRef(
          {
            agent: MAIN,
            kind: update["status"] === "failed" ? "error" : "result",
            title: "",
            body: clip(textOf(update["content"]) || show(update["rawOutput"] ?? "")),
          },
          update["toolCallId"],
        ),
      );
    } else if (kind === "compaction_update") {
      kiroCompaction(update, reader);
    } else if (event["type"] === "metadata") {
      const metered = Array.isArray(data["meteringUsage"]) ? data["meteringUsage"] : [];
      const credits = metered.map(obj).filter((usage) => usage["unit"] === "credit");
      for (const usage of credits) {
        reader.credits = (reader.credits ?? 0) + num(usage["value"]);
      }
    } else if (event["type"] === "runFinished") {
      reader.final = txt(data["finalText"]);
    } else if (event["type"] === "runError") {
      reader.events.push({
        agent: MAIN,
        kind: "error",
        title: txt(data["stage"]),
        body: clip(txt(data["message"])),
      });
    }
  };
}

const PARSERS: Record<string, () => HarnessParser> = {
  claude: () => {
    const read = claudeReader();
    return {
      read,
      showsCompactions: true,
      mergeSubagents: (reader, cwd) => mergeClaudeSubagents(reader, cwd, read),
    };
  },
  opencode: () => ({ read: opencodeReader(), showsCompactions: false }),
  kiro: () => ({ read: kiroReader(), showsCompactions: true }),
};

export function toolMixOf(events: RunEvent[]): ToolMix {
  const mix: ToolMix = [{}];
  for (const event of events.filter((each) => each.agent === MAIN)) {
    if (event.kind === "compact") {
      mix.push({});
    } else if (event.kind === "tool") {
      const segment = mix.at(-1) ?? {};
      segment[event.title] = (segment[event.title] ?? 0) + 1;
    }
  }
  return mix;
}

function alive(pid: unknown): boolean {
  try {
    process.kill(num(pid), PROBE_SIGNAL);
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
  const parser = PARSERS[harness]?.() ?? null;
  const reader: Reader = {
    events: [],
    agents: {},
    streamed: null,
    reported: null,
    credits: null,
    cost: null,
    subCost: null,
    contexts: [],
    model: "",
    final: "",
    session: "",
    tasks: new Map(),
  };
  let end: Obj = {};
  let hasCliEvents = false;
  for (const line of lines) {
    if (!line.trim()) {
      continue;
    }
    const event = parseObj(line);
    if (event?.["alphonse"] === "end") {
      end = event;
    } else if (event && parser) {
      hasCliEvents = true;
      parser.read(event, reader);
    } else {
      // Plain text: a custom stage_command or a CLI run without JSON output.
      reader.final = reader.final ? `${reader.final}\n${line}` : line;
      reader.events.push({ agent: MAIN, kind: "text", title: "", body: clip(line) });
    }
  }
  parser?.mergeSubagents?.(reader, txt(meta["cwd"]) || ROOT);
  const ended = "end" in end;
  if (ended) {
    // A subagent with no status of its own ends as its run did.
    const outcome = end["exit"] === EXIT.ok ? "done" : "failed";
    for (const agent of Object.values(reader.agents)) {
      agent.status = agent.status === "live" ? outcome : agent.status;
    }
  }
  const toolMix = toolMixOf(reader.events);
  const exit = typeof end["exit"] === "number" ? end["exit"] : null;
  const live = !ended && alive(meta["pid"]);
  const subCompactions = reader.events.filter(
    (event) => event.kind === "compact" && event.agent !== MAIN,
  ).length;
  return {
    id,
    source: txt(meta["source"]),
    harness,
    job: txt(meta["job"]),
    stage: txt(meta["stage"]),
    start: txt(meta["start"]),
    end: txt(end["end"]),
    exit,
    live,
    outcome: live ? null : outcomeOf(exit),
    model: reader.model,
    tokens: reader.reported ?? reader.streamed,
    credits: reader.credits,
    cost: reader.cost,
    subCost: reader.subCost,
    agents: reader.agents,
    requests: reader.contexts.length || null,
    firstContext: reader.contexts[0] ?? null,
    peakContext: reader.contexts.length ? Math.max(...reader.contexts) : null,
    compactions: hasCliEvents && parser?.showsCompactions ? toolMix.length - 1 : null,
    subCompactions: subCompactions || null,
    toolMix,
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

const summaries = new Map<string, { size: number; mtimeMs: number; summary: RunSummary }>();

/** A file that has not changed is not parsed again; a run with no end line may still be live. */
function summaryOf(name: string): RunSummary | null {
  const { size, mtimeMs } = statSync(join(RUNS_DIR, name));
  const cached = summaries.get(name);
  const unchangedAndFinished =
    cached && cached.size === size && cached.mtimeMs === mtimeMs && !cached.summary.live;
  if (unchangedAndFinished) {
    return cached.summary;
  }
  const run = readRun(runIdOf(name));
  if (!run) {
    return null;
  }
  const { events: _events, final: _final, ...summary } = run;
  summaries.set(name, { size, mtimeMs, summary });
  return summary;
}

const runFiles = (): string[] =>
  existsSync(RUNS_DIR) ? readdirSync(RUNS_DIR).filter((name) => name.endsWith(".jsonl")) : [];

/**
 * Saves the usage of every ended run among `names` that has no final row yet, and is the only code
 * that writes the `usage` table. A run whose loop died has no end line, so nothing saved it when it
 * stopped; this picks it up later as `interrupted`.
 */
export function settleRuns(names = runFiles()): void {
  if (!names.length) {
    return;
  }
  const settled = settledRunIds();
  for (const name of names.filter((each) => !settled.has(runIdOf(each)))) {
    const run = summaryOf(name);
    // Every run has a source. A file without one has no run header to trust.
    if (run?.source && !run.live) {
      saveUsage(usageOf(run));
    }
  }
}

/** The final message of this job's newest run, or empty when it has none. */
export function lastRunText(job: string): string {
  if (!existsSync(RUNS_DIR)) {
    return "";
  }
  const newest = readdirSync(RUNS_DIR)
    .filter((name) => name.endsWith(".jsonl"))
    .toSorted()
    .toReversed()
    .find((name) => summaryOf(name)?.job === job);
  return newest ? runFinalText(newest) : "";
}

function earlierRunFiles(): string[] {
  if (!existsSync(RUNS_DIR)) {
    return [];
  }
  const current = sessionRunIds(currentSession());
  return readdirSync(RUNS_DIR)
    .filter((name) => name.endsWith(".jsonl") && !current.has(runIdOf(name)))
    .filter((name) => !summaryOf(name)?.live);
}

export const earlierRunCount = (): number => earlierRunFiles().length;

export function clearPreviousSessions(): number {
  const removed = earlierRunFiles();
  settleRuns(removed);
  for (const name of removed) {
    rmSync(join(RUNS_DIR, name), { force: true });
    summaries.delete(name);
  }
  forgetRuns(removed.map(runIdOf));
  dropEmptySessions();
  return removed.length;
}

export function listRuns(job = ""): RunSummary[] {
  if (!existsSync(RUNS_DIR)) {
    return [];
  }
  const names = readdirSync(RUNS_DIR).filter((name) => name.endsWith(".jsonl"));
  for (const name of summaries.keys()) {
    if (!names.includes(name)) {
      summaries.delete(name);
    }
  }
  const current = sessionRunIds(currentSession());
  return names
    .toSorted()
    .toReversed()
    .flatMap((name) => {
      const summary = summaryOf(name);
      const shown = summary && (current.has(summary.id) || summary.live);
      return shown && (!job || summary.job === job) ? [summary] : [];
    })
    .slice(0, LIST_RUNS);
}

export function runDetail(id: string): (RunSummary & { events: RunEvent[] }) | null {
  const run = readRun(id);
  if (!run) {
    return null;
  }
  const { final: _final, ...detail } = run;
  return detail;
}
