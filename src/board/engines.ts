// Chat turns through the agent CLIs: claude, opencode, kiro. Ported from bin/board (Phase 5).
import { spawn } from "node:child_process";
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
import { LockBusy, flock } from "../lib/lock.ts";
import { pyDumps } from "../lib/json.ts";
import { ROOT, STATE, SKILL_DIR, audit, config, now } from "../job/state.ts";
import { askSystem } from "../job/board.ts";
import { type Obj, isObj, obj, txt } from "../lib/value.ts";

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
const estimate = (text: string): number => Math.ceil(text.length / 4);
const AUTH_FAILURE =
  /not logged in|\/login|log ?in again|sign in again|authentication (failed|error|required)|unauthori[sz]ed|invalid api key|\b401\b|token.{0,20}expired|session expired/i;
const chatTokens = new Map<string, number>(); // session id -> tokens in that conversation's context

export const chatKey = { value: "" };

class Busy extends Error {}
class AuthBlocked extends Error {}

/** Engines the project allows, `engines` in config.json. Only the project's own harness by default. */
export function enabledEngines(): string[] {
  const cfg = config();
  const harness = cfg["harness"];
  const fallback = typeof harness === "string" && harness in ENGINES ? [harness] : ["claude"];
  const allowed = cfg["engines"] ?? fallback;
  return Array.isArray(allowed)
    ? Object.keys(ENGINES).filter((n) => allowed.includes(n))
    : fallback;
}

const engines = (): string[] => enabledEngines().filter((n) => Bun.which(ENGINES[n] ?? ""));

/** Model names to suggest per installed CLI. It never starts one: a page load must not launch an agent. */
export const modelChoices = (): Record<string, string[]> =>
  Object.fromEntries(engines().map((n) => [n, n === "claude" ? CLAUDE_MODELS : []]));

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
    } catch (e) {
      throw e instanceof LockBusy ? new Busy() : e;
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
      child.stdout?.on("data", (d: Buffer) => (out += d.toString()));
      child.stderr?.on("data", (d: Buffer) => (err += d.toString()));
      if (stdin !== null) {
        // An agent that exits before reading its prompt closes the pipe; without a handler that EPIPE kills the board.
        child.stdin?.on("error", (e) =>
          console.log(`${engine} closed its stdin early: ${e.message}`),
        );
        child.stdin?.end(stdin);
      }
      const code = await new Promise<number>((resolve, reject) => {
        const timer = setTimeout(() => {
          try {
            killGroup(pid, true);
          } catch {
            // the timeout is the failure worth reporting, not a failed cleanup
          }
          reject(new Error(`timed out after ${ASK_TIMEOUT / 1000}s`));
        }, ASK_TIMEOUT);
        child.on("error", (e) => {
          clearTimeout(timer);
          reject(e);
        });
        child.on("close", (c) => {
          clearTimeout(timer);
          resolve(c ?? -1);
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
): [string[], string | null] {
  if (engine === "claude") {
    const args = [
      exe, "-p", "--output-format", "json", "--append-system-prompt", system, "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--tools", "Read,Grep,Glob,Bash",
      "--allowedTools", `Bash(${me} standing:*)`, `Bash(${me} times)`, `Bash(${me} act:*)`, `Bash(${me} brief:*)`, `Bash(${me} note:*)`, `Bash(${me} edit:*)`, `Bash(${me} create:*)`,
      `Bash(${me} pipeline show)`, `Bash(${me} pipeline propose:*)`, `Bash(${me} pipeline clear)`, "Bash(git add*)", "Bash(git commit*)", "Bash(git push*)", "Read", "Grep", "Glob",
      ...(model ? ["--model", model] : []), ...(effort ? ["--effort", effort] : []), ...(session ? ["--resume", session] : []),
    ]; // oxfmt-ignore
    return [args, question.slice(0, 4000)];
  }
  const prompt = `${system}\n\nUser: ${question.slice(0, 4000)}`;
  if (engine === "opencode") {
    const pick = model && effort && !model.includes("#") ? `${model}#${effort}` : model;
    return [
      [
        exe,
        "run",
        "--auto",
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

/** (session id, answer, error) from kiro's stream-json lines: the last runFinished event holds all three. */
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

const kiroSessionFile = () => join(STATE, "kiro-session");
const loadKiroSession = (): string => {
  try {
    return readFileSync(kiroSessionFile(), "utf8").trim();
  } catch {
    return "";
  }
};
/** One Kiro conversation per project, shared by every board and chat box. */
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

/** Compaction trigger and window, as token counts. Bad config values fall back to the defaults. */
function compactLimits(): { at: number; window: number } {
  const cfg = config();
  const pick = (v: unknown, dflt: number): number => (typeof v === "number" && v > 0 ? v : dflt);
  const window = pick(cfg["compact_window"], COMPACT_WINDOW);
  return { at: (compactPct(cfg["compact_at"]) * window) / 100, window };
}

const compactPct = (v: unknown): number =>
  Math.min(typeof v === "number" && v > 0 ? v : COMPACT_AT, 95);

/** The board-wide Auto-compact switch, `auto_compact` in config.json. On unless set to false. */
export function compactSetting(): { auto_compact: boolean; compact_at: number } {
  const cfg = config();
  return { auto_compact: cfg["auto_compact"] !== false, compact_at: compactPct(cfg["compact_at"]) };
}

/** Set only `auto_compact`, keeping every other key in config.json as written. */
export function setAutoCompact(on: boolean): void {
  config(); // refuses a config.json that is not a JSON object
  const path = join(STATE, "config.json");
  const raw: unknown = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  mkdirSync(STATE, { recursive: true });
  writeFileSync(path, `${JSON.stringify({ ...obj(raw), auto_compact: on }, null, 2)}\n`);
  audit("auto-compact", "", on ? "on" : "off");
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;

/** One chat turn through the chosen CLI for one board. */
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
  let session = engine === "kiro" ? loadKiroSession() : session0;
  const { at, window } = compactLimits();
  let seed = "";
  if (!summarizing && session && compactSetting().auto_compact && (chatTokens.get(session) ?? 0) >= at) {
    // Summarise inside the old session, on the cheap model for claude. If that fails, keep going in the old session.
    const cheapClaude = engine === "claude";
    const sum = await ask(board, jid, SUMMARIZE, session, engine, cheapClaude ? ACT_MODEL : "", cheapClaude ? ACT_EFFORT : "", false, boards, true);
    seed = txt(sum["answer"]).trim().slice(0, SUMMARY_MAX);
    if (seed) {
      session = "";
    }
  } // oxfmt-ignore
  if (engine === "opencode" && !session) {
    session = `alphonse-${crypto.randomUUID()}`; // opencode prints no session id, but `--session` creates the one it is given
  }
  const system =
    askSystem(jid, board, act) + (seed ? `\n\nSummary of the earlier chat:\n${seed}` : "");
  const used = (answer: string, reported = 0): number =>
    reported ||
    (chatTokens.get(session) ?? estimate(system)) + estimate(question) + estimate(answer);
  const extra = (tokens: number): Obj => ({ context_pct: Math.round((tokens * 100) / window) });
  const note = (answer: string): string => (seed ? `${COMPACTED}\n\n${answer}` : answer);
  const [args, stdin] = askArgs(
    engine,
    exe,
    realpathSync(join(SKILL_DIR, "bin", "job")),
    system,
    question,
    session,
    model,
    EFFORTS.includes(effort) ? effort : "",
  );
  let r: Done;
  try {
    r = await runAgent(engine, args, stdin, {
      ...process.env,
      ALPHONSE_ROOT: ROOT,
      ALPHONSE_CHAT_KEY: chatKey.value,
    });
  } catch (e) {
    if (e instanceof AuthBlocked) {
      return {
        error: `${engine} needs you to sign in again. Alphonse will not log in or retry for you. Sign in yourself, then run: rm ${e.message}`,
      };
    }
    if (e instanceof Busy) {
      return {
        error:
          "another agent is running for this project (one at a time). Try again when it finishes.",
      };
    }
    return { error: `chat failed: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (engine === "claude") {
    let out: unknown;
    try {
      out = JSON.parse(r.out);
    } catch {
      return { error: (r.err || r.out).trim().slice(-500) || "claude returned nothing" };
    }
    const o = obj(out);
    if (o["is_error"]) {
      return { error: (txt(o["result"]) || "claude reported an error").slice(0, 500) };
    }
    const sid = txt(o["session_id"]);
    // claude reports the real size of the last request, so use it over the estimate.
    const u = obj(o["usage"]);
    const reported = ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "output_tokens"].reduce((n, k) => {
      const v = u[k];
      return n + (typeof v === "number" ? v : 0);
    }, 0);
    const tokens = used(txt(o["result"]), reported);
    countTurn(session, sid, tokens);
    // claude reports which model answered; that is how the board can show what "default" means.
    const model = Object.keys(obj(o["modelUsage"]))[0] ?? "";
    return { answer: note(txt(o["result"])), session: sid, ...extra(tokens), ...(model ? { model } : {}) };
  } // oxfmt-ignore
  if (engine === "kiro") {
    const [sid, answer, error] = kiroResult(r.out);
    if (r.code || error || !answer) {
      if (session || seed) {
        saveKiroSession("");
      }
      return {
        error: (error || r.err.trim() || r.out.trim() || `kiro exited ${r.code}`).slice(-500),
      };
    }
    saveKiroSession(sid);
    const tokens = used(answer);
    countTurn(session, sid, tokens);
    return { answer: note(answer.trim()), session: sid, ...extra(tokens) };
  }
  const text = r.out.replace(ANSI, "").trim();
  if (r.code || !text) {
    return {
      error: (r.err.replace(ANSI, "").trim() || text || `${engine} exited ${r.code}`).slice(-500),
    };
  }
  const tokens = used(text);
  countTurn(session, session, tokens);
  return { answer: note(text), session, ...extra(tokens) };
}
