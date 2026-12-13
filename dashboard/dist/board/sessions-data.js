// Generated from board/sessions-data.ts by scripts/build-dashboard.ts. Do not edit.
import { isRecord } from "/static/store/payloads.js";
const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const THOUSAND = 1000;
const MILLION = 1e6;
export const text = (value) => typeof value === "string" ? value : "";
const count = (value) => typeof value === "number" ? value : 0;
export function parseTokens(raw) {
  return isRecord(raw) ? {
    input: count(raw["input"]),
    cacheRead: count(raw["cacheRead"]),
    cacheWrite: count(raw["cacheWrite"]),
    output: count(raw["output"])
  } : null;
}
function parseAgents(raw) {
  if (!isRecord(raw)) {
    return {};
  }
  return Object.fromEntries(Object.entries(raw).map(([id, agent]) => [
    id,
    isRecord(agent) ? {
      label: text(agent["label"]),
      status: text(agent["status"]),
      tokens: parseTokens(agent["tokens"])
    } : { label: text(agent), status: "", tokens: null }
  ]));
}
export function parseRun(raw) {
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
    events: events.filter(isRecord).map((event) => ({
      agent: text(event["agent"]),
      kind: text(event["kind"]),
      title: text(event["title"]),
      body: text(event["body"]),
      ref: text(event["ref"])
    }))
  };
}
export function parseAudit(raw) {
  return (Array.isArray(raw) ? raw : []).filter(isRecord).map((line) => ({
    ts: text(line["ts"]),
    actor: text(line["actor"]),
    action: text(line["action"]),
    job: text(line["job"]),
    detail: text(line["detail"])
  }));
}
export function short(value) {
  if (value >= MILLION) {
    return `${(value / MILLION).toFixed(1)}M`;
  }
  return value >= THOUSAND ? `${Math.round(value / THOUSAND)}k` : String(value);
}
export function duration(run) {
  const start = Date.parse(run.start);
  const end = run.end ? Date.parse(run.end) : Date.now();
  if (Number.isNaN(start) || Number.isNaN(end)) {
    return "";
  }
  const seconds = Math.max(0, Math.round((end - start) / MS_PER_SECOND));
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
  return minutes ? `${minutes}m ${seconds % SECONDS_PER_MINUTE}s` : `${seconds}s`;
}
export function status(run) {
  if (run.live) {
    return "live";
  }
  if (run.exit === null) {
    return "stopped";
  }
  return run.exit === 0 ? "ok" : `exit ${run.exit}`;
}
export function sumTokens(list) {
  return list.reduce((sum, tokens) => ({
    input: sum.input + (tokens?.input ?? 0),
    cacheRead: sum.cacheRead + (tokens?.cacheRead ?? 0),
    cacheWrite: sum.cacheWrite + (tokens?.cacheWrite ?? 0),
    output: sum.output + (tokens?.output ?? 0)
  }), { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 });
}
const SUMMARY_KEYS = [
  "command",
  "file_path",
  "path",
  "pattern",
  "query",
  "url",
  "description",
  "prompt"
];
export function toolSummary(body) {
  let input;
  try {
    input = JSON.parse(body);
  } catch {
    return body.split(`
`).find((line) => line.trim() && line.trim() !== "{")?.trim() ?? "";
  }
  if (!isRecord(input)) {
    return text(input);
  }
  const key = SUMMARY_KEYS.find((name) => typeof input[name] === "string" && input[name]);
  const first = Object.values(input).find((value) => typeof value === "string" && value);
  return text(key ? input[key] : first).split(`
`)[0] ?? "";
}
export function steps(events) {
  const list = [];
  const open = [];
  for (const event of events) {
    if (event.kind === "text") {
      list.push({ call: null, output: null, text: event });
    } else if (event.kind === "tool") {
      const step = { call: event, output: null, text: null };
      list.push(step);
      open.push(step);
    } else {
      const index = open.findIndex((step) => step.call?.agent === event.agent && (event.ref ? step.call.ref === event.ref : true));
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
