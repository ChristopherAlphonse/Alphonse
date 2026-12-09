import { spawn, spawnSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { killGroup, procStart } from "../lib/compat.ts";
import { CONFIG_FILE } from "../lib/config.ts";
import { LockBusy, flock } from "../lib/lock.ts";
import { pyDumps } from "../lib/json.ts";
import { ROOT, STATE, SKILL_DIR, audit, config, now } from "../job/state.ts";
import { askSystem } from "../job/board.ts";
import { type Obj, isObj, obj, txt } from "../lib/value.ts";

const CHARS_PER_TOKEN = 4;
const MS_PER_SECOND = 1000;
const MAX_QUESTION_CHARS = 4000;
const PERCENT = 100;
const MAX_COMPACT_PCT = 95;
const ERROR_TAIL_CHARS = 500;

export const ENGINES: Record<string, string> = {
  claude: "claude",
  opencode: "opencode",
  kiro: "kiro-cli",
};
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:/@#-]{0,99}$/;
const CLAUDE_MODELS = [
  "opus",
  "sonnet",
  "haiku",
  "claude-fable-5-2",
  "claude-opus-5-5",
  "claude-sonnet-5-5",
  "claude-haiku-5-5",
];
const ACT_MODEL = "haiku";
const ACT_EFFORT = "low";
const ASK_TIMEOUT = 300_000;
// A resumed chat slows and costs more as it grows. Past COMPACT_AT percent of the window, the chat is summarised and restarted.
// opencode and kiro report no usage and the window differs per model, so both are config keys (compact_at, compact_window).
const COMPACT_AT = 50;
const COMPACT_WINDOW = 200_000;
const SUMMARY_MAX = 6000;
const COMPACTED = "Compacted the earlier chat to keep it fast. A summary of it carried over.";
const SUMMARIZE =
  "Summarise this conversation so a new session can continue it: the goal, decisions made, job ids and files involved, and anything still open. Plain text, under 400 words. Do not run any tools.";
const estimate = (text: string): number => Math.ceil(text.length / CHARS_PER_TOKEN);
const AUTH_FAILURE =
  /not logged in|\/login|log ?in again|sign in again|authentication (failed|error|required)|unauthori[sz]ed|invalid api key|\b401\b|token.{0,20}expired|session expired/i;
const chatTokens = new Map<string, number>();
// Incognito chats live only in this map: no CLI session is resumed, so each turn carries the earlier ones in its prompt.
const INCOGNITO_PREFIX = "incognito-";
const INCOGNITO_KEEP_CHARS = 12_000;
const INCOGNITO_MAX_CHATS = 20;
const FORGET_TIMEOUT = 30_000;
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const incognitoChats = new Map<string, string[]>();

export const chatKey = { value: "" };

class Busy extends Error {}
class AuthBlocked extends Error {}

export function enabledEngines(): string[] {
  const cfg = config();
  const harness = cfg["harness"];
  const fallback = typeof harness === "string" && harness in ENGINES ? [harness] : ["claude"];
  const allowed = cfg["engines"] ?? fallback;
  return Array.isArray(allowed)
    ? Object.keys(ENGINES).filter((name) => allowed.includes(name))
    : fallback;
}

const engines = (): string[] => enabledEngines().filter((name) => Bun.which(ENGINES[name] ?? ""));

/** Model names to suggest per installed CLI. It never starts one: a page load must not launch an agent. */
export const modelChoices = (): Record<string, string[]> =>
  Object.fromEntries(engines().map((name) => [name, name === "claude" ? CLAUDE_MODELS : []]));

type Done = { code: number; out: string; err: string };

/** The one place the board starts a CLI. One agent at a time per project, shared with tick passes. */
async function runAgent(
  engine: string,
  args: string[],
  stdin: string | null,
  env: Record<string, string | undefined>,
): Promise<Done> {
  const run = join(STATE, "run");
  mkdirSync(run, { recursive: true });
  const block = join(run, `auth-${engine}.block`);
  if (existsSync(block)) {
    throw new AuthBlocked(block);
  }
  const lockPath = join(run, "agent.lock");
  const slot = openSync(lockPath, "w");
  try {
    try {
      flock(slot, lockPath, true);
    } catch (error) {
      throw error instanceof LockBusy ? new Busy() : error;
    }
    const [exe = "", ...rest] = args;
    const child = spawn(exe, rest, {
      cwd: ROOT,
      env,
      detached: true,
      stdio: [stdin === null ? "ignore" : "pipe", "pipe", "pipe"],
    });
    const pid = child.pid ?? 0;
    const rec = join(run, `${process.pid}-${pid}.json`);
    writeFileSync(
      rec,
      pyDumps({
        tick: process.pid,
        tick_start: procStart(process.pid),
        pgid: pid,
        start: procStart(pid),
        harness: engine,
      }),
    );
    try {
      let out = "";
      let err = "";
      child.stdout?.on("data", (chunk: Buffer) => (out += chunk.toString()));
      child.stderr?.on("data", (chunk: Buffer) => (err += chunk.toString()));
      if (stdin !== null) {
        // An agent that exits before reading its prompt closes the pipe; without a handler that EPIPE kills the board.
        child.stdin?.on("error", (error) =>
          console.log(`${engine} closed its stdin early: ${error.message}`),
        );
        child.stdin?.end(stdin);
      }
      const code = await new Promise<number>((resolve, reject) => {
        const timer = setTimeout(() => {
          try {
            killGroup(pid, true);
          } catch (killError) {
            console.log("engines: cannot kill agent group", killError);
          }
          reject(new Error(`timed out after ${ASK_TIMEOUT / MS_PER_SECOND}s`));
        }, ASK_TIMEOUT);
        child.on("error", (error) => {
          clearTimeout(timer);
          reject(error);
        });
        child.on("close", (exitCode) => {
          clearTimeout(timer);
          resolve(exitCode ?? -1);
        });
      });
      audit("agent", "", `${engine} pgid ${pid} exit ${code}`);
      if (code && AUTH_FAILURE.test(`${out}\n${err}`)) {
        writeFileSync(block, `${engine} refused its login on ${now()}\n`);
      }
      return { code, out, err };
    } finally {
      rmSync(rec, { force: true });
    }
  } finally {
    closeSync(slot);
  }
}

/** The command line for one chat turn. Only claude can limit the shell commands; the others run with the user's own tools. */
function askArgs(
  engine: string,
  exe: string,
  me: string,
  system: string,
  question: string,
  session: string,
  model: string,
  effort: string,
  incognito: boolean,
): [string[], string | null] {
  if (engine === "claude") {
    const args = [
      exe, "-p", "--output-format", "json", "--append-system-prompt", system, "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--tools", "Read,Grep,Glob,Bash",
      "--allowedTools", `Bash(${me} standing:*)`, `Bash(${me} times)`, `Bash(${me} act:*)`, `Bash(${me} brief:*)`, `Bash(${me} note:*)`, `Bash(${me} edit:*)`, `Bash(${me} create:*)`,
      `Bash(${me} pipeline show)`, `Bash(${me} pipeline propose:*)`, `Bash(${me} pipeline clear)`, "Bash(git add*)", "Bash(git commit*)", "Bash(git push*)", "Read", "Grep", "Glob",
      ...(model ? ["--model", model] : []), ...(effort ? ["--effort", effort] : []), ...(session ? ["--resume", session] : []), ...(incognito ? ["--no-session-persistence"] : []),
    ]; // oxfmt-ignore
    return [args, question.slice(0, MAX_QUESTION_CHARS)];
  }
  const prompt = `${system}\n\nUser: ${question.slice(0, MAX_QUESTION_CHARS)}`;
  if (engine === "opencode") {
    const pick = model && effort && !model.includes("#") ? `${model}#${effort}` : model;
    return [
      [
        exe,
        "run",
        "--auto",
        "--format",
        "json",
        ...(pick ? ["--model", pick] : []),
        ...(session ? ["--session", session] : []),
        prompt,
      ],
      null,
    ];
  }
  return [
    [
      exe,
      "chat",
      "--v3",
      "--output-format",
      "stream-json",
      "--trust-tools=execute_bash,fs_read",
      ...(session ? ["--resume-id", session] : []),
      ...(model ? ["--model", model] : []),
      ...(effort ? ["--effort", effort] : []),
      prompt,
    ],
    null,
  ];
}

function kiroResult(stdout: string): [string, string, string] {
  for (const line of stdout.split("\n").reverse()) {
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (isObj(event) && event["type"] === "runFinished") {
      const data = obj(event["data"]);
      const ok = data["status"] === "success";
      const text = txt(data["finalText"]);
      return [
        txt(data["sessionId"]),
        ok ? text : "",
        ok ? "" : txt(data["finalText"] || data["status"]) || "kiro failed",
      ];
    }
  }
  return ["", "", ""];
}

/** `opencode run --format json` prints one event per line, each with the real `ses_` id. */
function opencodeResult(stdout: string): [string, string, string] {
  let sid = "";
  const texts: string[] = [];
  const errors: string[] = [];
  for (const line of stdout.split("\n")) {
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isObj(event)) {
      continue;
    }
    sid ||= txt(event["sessionID"]);
    if (event["type"] === "text") {
      texts.push(txt(obj(event["part"])["text"]).trim());
    }
    if (event["type"] === "error") {
      const error = obj(event["error"]);
      errors.push(txt(obj(error["data"])["message"]) || txt(error["name"]) || "opencode failed");
    }
  }
  return [sid, texts.filter(Boolean).join("\n\n"), errors.join("\n")];
}

/** claude saved nothing (--no-session-persistence); opencode and kiro save every turn and have no such flag, so delete it. */
function forgetSession(engine: string, exe: string, sid: string): string {
  if (engine === "claude" || !sid) {
    return "";
  }
  const args =
    engine === "opencode" ? ["session", "delete", sid] : ["chat", "--delete-session", sid];
  const done = spawnSync(exe, args, { cwd: ROOT, encoding: "utf8", timeout: FORGET_TIMEOUT });
  const out = `${done.stdout}\n${done.stderr}`.replace(ANSI, "").trim();
  // opencode prints its errors and still exits 0.
  if (done.status === 0 && !/error/i.test(out)) {
    return "";
  }
  audit("incognito", "", `${engine} kept session ${sid}`);
  return `${ENGINES[engine]} kept this turn's session ${sid}; delete it with \`${ENGINES[engine]} ${args.join(" ")}\`. ${out.slice(-ERROR_TAIL_CHARS)}`.trim();
}

function incognitoChat(token: string): { id: string; turns: string[] } {
  const known = incognitoChats.get(token);
  if (token.startsWith(INCOGNITO_PREFIX) && known) {
    return { id: token, turns: known };
  }
  const id = `${INCOGNITO_PREFIX}${crypto.randomUUID()}`;
  incognitoChats.set(id, []);
  // A Map iterates in insertion order, so the first key is the oldest chat.
  for (const old of incognitoChats.keys()) {
    if (incognitoChats.size <= INCOGNITO_MAX_CHATS) {
      break;
    }
    incognitoChats.delete(old);
  }
  return { id, turns: incognitoChats.get(id) ?? [] };
}

export function endIncognito(token: string): boolean {
  return incognitoChats.delete(token);
}

function earlierTurns(turns: string[]): string {
  const kept: string[] = [];
  let size = 0;
  for (const turn of turns.toReversed()) {
    size += turn.length;
    if (size > INCOGNITO_KEEP_CHARS) {
      break;
    }
    kept.unshift(turn);
  }
  return kept.length
    ? `\n\nEarlier in this incognito chat, newest last:\n${kept.join("\n\n")}`
    : "";
}

const kiroSessionFile = () => join(STATE, "kiro-session");
const loadKiroSession = (): string => {
  try {
    return readFileSync(kiroSessionFile(), "utf8").trim();
  } catch {
    return "";
  }
};
function saveKiroSession(session: string): void {
  mkdirSync(STATE, { recursive: true });
  if (session) {
    writeFileSync(kiroSessionFile(), `${session}\n`);
  } else {
    rmSync(kiroSessionFile(), { force: true });
  }
}

function countTurn(old: string, now_: string, tokens: number): void {
  chatTokens.delete(old);
  if (now_) {
    chatTokens.set(now_, tokens);
  }
}

function compactLimits(): { at: number; window: number } {
  const cfg = config();
  const pick = (value: unknown, dflt: number): number =>
    typeof value === "number" && value > 0 ? value : dflt;
  const window = pick(cfg["compact_window"], COMPACT_WINDOW);
  return { at: (compactPct(cfg["compact_at"]) * window) / PERCENT, window };
}

const compactPct = (value: unknown): number =>
  Math.min(typeof value === "number" && value > 0 ? value : COMPACT_AT, MAX_COMPACT_PCT);

export function compactSetting(): { auto_compact: boolean; compact_at: number } {
  const cfg = config();
  return { auto_compact: cfg["auto_compact"] !== false, compact_at: compactPct(cfg["compact_at"]) };
}

export function setAutoCompact(on: boolean): void {
  config();
  const path = join(STATE, CONFIG_FILE);
  const raw: unknown = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  mkdirSync(STATE, { recursive: true });
  writeFileSync(path, `${JSON.stringify({ ...obj(raw), auto_compact: on }, null, 2)}\n`);
  audit("auto-compact", "", on ? "on" : "off");
}

export async function ask(
  board: string,
  jid: string,
  question: string,
  session0: string,
  engine0: string,
  model0: string,
  effort0: string,
  act: boolean,
  boards: string[],
  incognito = false,
  summarizing = false,
): Promise<Obj> {
  if (!boards.includes(board)) {
    return { error: `no board '${board}'` };
  }
  const engine = engine0 in ENGINES ? engine0 : (enabledEngines()[0] ?? "claude");
  if (!enabledEngines().includes(engine)) {
    return {
      error: `${engine} is not enabled. Add it to \`engines\` in .planning/alphonse/config.json.`,
    };
  }
  // Act mode does small, mechanical board edits, so unless the user picked one, claude runs the cheapest model at low effort.
  const cheap = act && engine === "claude";
  const model = model0 || (cheap ? ACT_MODEL : "");
  const effort = effort0 || (cheap ? ACT_EFFORT : "");
  const exe = Bun.which(ENGINES[engine] ?? "");
  if (!exe) {
    return { error: `${ENGINES[engine]} was not found on PATH` };
  }
  if (model && !MODEL_NAME.test(model)) {
    return { error: `bad model name '${model}'` };
  }
  const chat = incognito ? incognitoChat(session0) : null;
  let session = "";
  if (!chat) {
    session = engine === "kiro" ? loadKiroSession() : session0;
  }
  const { at, window } = compactLimits();
  let seed = "";
  if (!summarizing && session && compactSetting().auto_compact && (chatTokens.get(session) ?? 0) >= at) {
    // Summarise inside the old session, on the cheap model for claude. If that fails, keep going in the old session.
    const cheapClaude = engine === "claude";
    const sum = await ask(board, jid, SUMMARIZE, session, engine, cheapClaude ? ACT_MODEL : "", cheapClaude ? ACT_EFFORT : "", false, boards, false, true);
    seed = txt(sum["answer"]).trim().slice(0, SUMMARY_MAX);
    if (seed) {
      session = "";
    }
  } // oxfmt-ignore
  const system =
    askSystem(jid, board, act) +
    (seed ? `\n\nSummary of the earlier chat:\n${seed}` : "") +
    (chat ? earlierTurns(chat.turns) : "");
  const used = (answer: string, reported = 0): number =>
    reported ||
    (chatTokens.get(session) ?? estimate(system)) + estimate(question) + estimate(answer);
  const extra = (tokens: number): Obj => ({ context_pct: Math.round((tokens * PERCENT) / window) });
  const note = (answer: string): string => (seed ? `${COMPACTED}\n\n${answer}` : answer);
  const kept = (sid: string): string => (chat ? forgetSession(engine, exe, sid) : "");
  const reply = (answer: string, sid: string, tokens: number, more: Obj = {}): Obj => {
    if (!chat) {
      countTurn(session, sid, tokens);
      return { answer: note(answer), session: sid, ...extra(tokens), ...more };
    }
    chat.turns.push(`User: ${question.slice(0, MAX_QUESTION_CHARS)}\n\nAgent: ${answer}`);
    const warning = kept(sid);
    return { answer: warning ? `${answer}\n\n${warning}` : answer, session: chat.id, incognito: true, ...extra(tokens), ...more };
  }; // oxfmt-ignore
  const [args, stdin] = askArgs(
    engine,
    exe,
    realpathSync(join(SKILL_DIR, "bin", "job")),
    system,
    question,
    session,
    model,
    EFFORTS.includes(effort) ? effort : "",
    chat !== null,
  );
  let done: Done;
  try {
    done = await runAgent(engine, args, stdin, {
      ...process.env,
      ALPHONSE_ROOT: ROOT,
      ALPHONSE_CHAT_KEY: chatKey.value,
    });
  } catch (error) {
    if (error instanceof AuthBlocked) {
      return {
        error: `${engine} needs you to sign in again. Alphonse will not log in or retry for you. Sign in yourself, then run: rm ${error.message}`,
      };
    }
    if (error instanceof Busy) {
      return {
        error:
          "another agent is running for this project (one at a time). Try again when it finishes.",
      };
    }
    return { error: `chat failed: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (engine === "claude") {
    let out: unknown;
    try {
      out = JSON.parse(done.out);
    } catch {
      return { error: (done.err || done.out).trim().slice(-ERROR_TAIL_CHARS) || "claude returned nothing" };
    }
    const parsed = obj(out);
    if (parsed["is_error"]) {
      return { error: (txt(parsed["result"]) || "claude reported an error").slice(0, ERROR_TAIL_CHARS) };
    }
    const sid = txt(parsed["session_id"]);
    // claude reports the real size of the last request, so use it over the estimate.
    const usageRecord = obj(parsed["usage"]);
    const reported = ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "output_tokens"].reduce((total, key) => {
      const count = usageRecord[key];
      return total + (typeof count === "number" ? count : 0);
    }, 0);
    const tokens = used(txt(parsed["result"]), reported);
    // claude reports which model answered; that is how the board can show what "default" means.
    const answeredModel = Object.keys(obj(parsed["modelUsage"]))[0] ?? "";
    return reply(txt(parsed["result"]), sid, tokens, answeredModel ? { model: answeredModel } : {});
  } // oxfmt-ignore
  if (engine === "kiro") {
    const [sid, answer, error] = kiroResult(done.out);
    if (done.code || error || !answer) {
      if (!chat && (session || seed)) {
        saveKiroSession("");
      }
      const failed = (error || done.err.trim() || done.out.trim() || `kiro exited ${done.code}`).slice(-ERROR_TAIL_CHARS);
      return { error: [failed, kept(sid)].filter(Boolean).join("\n\n") };
    }
    if (!chat) {
      saveKiroSession(sid);
    }
    return reply(answer.trim(), sid, used(answer));
  } // oxfmt-ignore
  const [sid, answer, error] = opencodeResult(done.out);
  if (done.code || error || !answer) {
    const failed = (error || done.err.replace(ANSI, "").trim() || done.out.replace(ANSI, "").trim() || `${engine} exited ${done.code}`).slice(-ERROR_TAIL_CHARS);
    return { error: [failed, kept(sid)].filter(Boolean).join("\n\n") };
  }
  return reply(answer, sid, used(answer));
} // oxfmt-ignore
