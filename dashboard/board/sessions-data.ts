import { isRecord } from "@/store/payloads.ts";

export interface Tokens {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
}

interface Agent {
  label: string;
  status: string;
  tokens: Tokens | null;
}

export interface RunEvent {
  agent: string;
  kind: string;
  title: string;
  body: string;
  ref: string;
}

export interface Run {
  id: string;
  source: string;
  harness: string;
  job: string;
  stage: string;
  start: string;
  end: string;
  exit: number | null;
  live: boolean;
  model: string;
  tokens: Tokens | null;
  agents: Record<string, Agent>;
  compactions: number;
  toolMix: Record<string, number>[];
  events: RunEvent[];
}

export interface AuditLine {
  ts: string;
  actor: string;
  action: string;
  job: string;
  detail: string;
}

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const THOUSAND = 1000;
const MILLION = 1_000_000;

export const text = (value: unknown): string => (typeof value === "string" ? value : "");
const count = (value: unknown): number => (typeof value === "number" ? value : 0);

function parseTokens(raw: unknown): Tokens | null {
  return isRecord(raw)
    ? {
        input: count(raw["input"]),
        cacheRead: count(raw["cacheRead"]),
        cacheWrite: count(raw["cacheWrite"]),
        output: count(raw["output"]),
      }
    : null;
}

function parseToolMix(raw: unknown): Record<string, number>[] {
  return (Array.isArray(raw) ? raw : [])
    .filter(isRecord)
    .map((segment) =>
      Object.fromEntries(Object.entries(segment).map(([tool, calls]) => [tool, count(calls)])),
    );
}

function parseAgents(raw: unknown): Record<string, Agent> {
  if (!isRecord(raw)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(raw).map(([id, agent]) => [
      id,
      isRecord(agent)
        ? {
            label: text(agent["label"]),
            status: text(agent["status"]),
            tokens: parseTokens(agent["tokens"]),
          }
        : { label: text(agent), status: "", tokens: null },
    ]),
  );
}

export function parseRun(raw: unknown): Run | null {
  if (!isRecord(raw)) {
    return null;
  }
  const events = Array.isArray(raw["events"]) ? raw["events"] : [];
  return {
    id: text(raw["id"]),
    source: text(raw["source"]),
    harness: text(raw["harness"]),
    job: text(raw["job"]),
    stage: text(raw["stage"]),
    start: text(raw["start"]),
    end: text(raw["end"]),
    exit: typeof raw["exit"] === "number" ? raw["exit"] : null,
    live: raw["live"] === true,
    model: text(raw["model"]),
    tokens: parseTokens(raw["tokens"]),
    agents: parseAgents(raw["agents"]),
    compactions: count(raw["compactions"]),
    toolMix: parseToolMix(raw["toolMix"]),
    events: events.filter(isRecord).map((event) => ({
      agent: text(event["agent"]),
      kind: text(event["kind"]),
      title: text(event["title"]),
      body: text(event["body"]),
      ref: text(event["ref"]),
    })),
  };
}

export function parseAudit(raw: unknown): AuditLine[] {
  return (Array.isArray(raw) ? raw : []).filter(isRecord).map((line) => ({
    ts: text(line["ts"]),
    actor: text(line["actor"]),
    action: text(line["action"]),
    job: text(line["job"]),
    detail: text(line["detail"]),
  }));
}

export function short(value: number): string {
  if (value >= MILLION) {
    return `${(value / MILLION).toFixed(1)}M`;
  }
  return value >= THOUSAND ? `${Math.round(value / THOUSAND)}k` : String(value);
}

export function localTime(utc: string): string {
  const date = new Date(utc);
  if (Number.isNaN(date.getTime())) {
    return utc;
  }
  return `${date.toLocaleDateString("en-CA")} ${date.toLocaleTimeString("en-US", { hour12: true })}`;
}

const LOOP_CLOCK = /^(\d{2}):(\d{2}):(\d{2})(?= )/;
const NOON = 12;
const MINUTE_GROUP = 2;
const SECOND_GROUP = 3;

export function twelveHourLine(line: string): string {
  const match = LOOP_CLOCK.exec(line);
  if (!match) {
    return line;
  }
  const hour = Number(match[1]);
  const clock = `${hour % NOON || NOON}:${match[MINUTE_GROUP]}:${match[SECOND_GROUP]} ${hour >= NOON ? "PM" : "AM"}`;
  return clock + line.slice(match[0].length);
}

export function duration(run: Run): string {
  const start = Date.parse(run.start);
  const end = run.end ? Date.parse(run.end) : Date.now();
  if (Number.isNaN(start) || Number.isNaN(end)) {
    return "";
  }
  const seconds = Math.max(0, Math.round((end - start) / MS_PER_SECOND));
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
  return minutes ? `${minutes}m ${seconds % SECONDS_PER_MINUTE}s` : `${seconds}s`;
}

export function status(run: Run): string {
  if (run.live) {
    return "live";
  }
  if (run.exit === null) {
    return "stopped";
  }
  return run.exit === 0 ? "ok" : `exit ${run.exit}`;
}

export function sumTokens(list: (Tokens | null)[]): Tokens {
  return list.reduce<Tokens>(
    (sum, tokens) => ({
      input: sum.input + (tokens?.input ?? 0),
      cacheRead: sum.cacheRead + (tokens?.cacheRead ?? 0),
      cacheWrite: sum.cacheWrite + (tokens?.cacheWrite ?? 0),
      output: sum.output + (tokens?.output ?? 0),
    }),
    { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 },
  );
}

const SUMMARY_KEYS = [
  "command",
  "file_path",
  "path",
  "pattern",
  "query",
  "url",
  "description",
  "prompt",
];

export function toolSummary(body: string): string {
  let input: unknown;
  try {
    input = JSON.parse(body);
  } catch {
    return (
      body
        .split("\n")
        .find((line) => line.trim() && line.trim() !== "{")
        ?.trim() ?? ""
    );
  }
  if (!isRecord(input)) {
    return text(input);
  }
  const key = SUMMARY_KEYS.find((name) => typeof input[name] === "string" && input[name]);
  const first = Object.values(input).find((value) => typeof value === "string" && value);
  return text(key ? input[key] : first).split("\n")[0] ?? "";
}

export interface Step {
  call: RunEvent | null;
  output: RunEvent | null;
  text: RunEvent | null;
}

export function steps(events: RunEvent[]): Step[] {
  const list: Step[] = [];
  const open: Step[] = [];
  for (const event of events) {
    if (event.kind === "text" || event.kind === "compact") {
      list.push({ call: null, output: null, text: event });
    } else if (event.kind === "tool") {
      const step = { call: event, output: null, text: null };
      list.push(step);
      open.push(step);
    } else {
      const index = open.findIndex(
        (step) =>
          step.call?.agent === event.agent && (event.ref ? step.call.ref === event.ref : true),
      );
      const [match] = index < 0 ? [] : open.splice(index, 1);
      if (match) {
        match.output = event;
      } else {
        list.push({ call: null, output: event, text: null });
      }
    }
  }
  return list;
}
