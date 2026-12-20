import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { now } from "../lib/time.ts";
import { arr, obj, parseObj, txt, type Obj } from "../lib/value.ts";
import {
  currentSession,
  dropEmptySessions,
  forgetRuns,
  recordRun,
  sessionRunIds,
} from "./sessions.ts";
import { STATE } from "./state.ts";

/** @lintignore the runs test imports it inside a subprocess source string, which knip cannot see */
export const RUNS_DIR = join(STATE, "runs");
const KEEP_RUNS = 200;
const LIST_RUNS = 60;
const MAX_EVENTS = 3000;
const MAX_BODY = 6000;
const RUN_ID = /^[0-9TZ-]+-\d+$/;
const JSON_INDENT = 2;
const PROBE_SIGNAL = 0;

export type RunLabel = { source: string; harness: string; job?: string; stage?: string };
/** `ref` ties a tool call to its result, so the board can show them as one row. */
export type RunEvent = { kind: string; title: string; body: string; ref?: string };
const withRef = (event: RunEvent, ref: unknown): RunEvent =>
  txt(ref) ? { ...event, ref: txt(ref) } : event;
export type ToolMix = Record<string, number>[];
export type RunSummary = RunLabel & {
  id: string;
  start: string;
  end: string;
  exit: number | null;
  live: boolean;
  credits: number | null;
  compactions: number;
  toolMix: ToolMix;
};

const runIdOf = (name: string): string => name.replace(/\.jsonl$/, "");

export function openRun(label: RunLabel, pid: number): string {
  mkdirSync(RUNS_DIR, { recursive: true });
  const old = readdirSync(RUNS_DIR).toSorted().slice(0, -KEEP_RUNS);
  for (const name of old) {
    rmSync(join(RUNS_DIR, name), { force: true });
  }
  forgetRuns(old.map(runIdOf));
  const start = now();
  const id = `${start.replaceAll(":", "-")}-${pid}`;
  const path = join(RUNS_DIR, `${id}.jsonl`);
  writeFileSync(path, `${JSON.stringify({ alphonse: "run", ...label, pid, start })}\n`);
  recordRun(id, label.job ?? "");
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
  clip(typeof value === "string" ? value : JSON.stringify(value ?? null, null, JSON_INDENT));

function textOf(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  return arr(content)
    .map((part) => txt(obj(part)["text"] ?? obj(obj(part)["content"])["text"]))
    .join("\n");
}

type Reader = { events: RunEvent[]; credits: number | null; final: string };

const COMPACTION_ENDS: Record<string, (update: Obj) => RunEvent> = {
  completed: (update) => ({
    kind: "compact",
    title: "",
    body: txt(update["compactionId"]),
  }),
  failed: (update) => ({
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
function readKiro(event: Obj, reader: Reader): void {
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
      reader.events.push({ kind: "text", title: "", body: chunk });
    }
  } else if (kind === "tool_call") {
    reader.events.push(
      withRef(
        {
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
    reader.credits = credits.reduce((sum, usage) => sum + num(usage["value"]), reader.credits ?? 0);
  } else if (event["type"] === "runFinished") {
    reader.final = txt(data["finalText"]);
  } else if (event["type"] === "runError") {
    reader.events.push({
      kind: "error",
      title: txt(data["stage"]),
      body: clip(txt(data["message"])),
    });
  }
}

export function toolMixOf(events: RunEvent[]): ToolMix {
  const mix: ToolMix = [{}];
  for (const event of events) {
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
  const isKiro = harness === "kiro";
  const reader: Reader = { events: [], credits: null, final: "" };
  let end: Obj = {};
  for (const line of lines) {
    if (!line.trim()) {
      continue;
    }
    const event = parseObj(line);
    if (event?.["alphonse"] === "end") {
      end = event;
    } else if (event && isKiro) {
      readKiro(event, reader);
    } else {
      // Plain text: a custom stage_command or a CLI run without JSON output.
      reader.final = reader.final ? `${reader.final}\n${line}` : line;
      reader.events.push({ kind: "text", title: "", body: clip(line) });
    }
  }
  const ended = "end" in end;
  const toolMix = toolMixOf(reader.events);
  return {
    id,
    source: txt(meta["source"]),
    harness,
    job: txt(meta["job"]),
    stage: txt(meta["stage"]),
    start: txt(meta["start"]),
    end: txt(end["end"]),
    exit: typeof end["exit"] === "number" ? end["exit"] : null,
    live: !ended && alive(meta["pid"]),
    credits: reader.credits,
    compactions: toolMix.length - 1,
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
