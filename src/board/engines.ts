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

const LIST_TIMEOUT = 5000;
let kiroModels: string[] | null = null;

function kiroModelList(): string[] {
  if (kiroModels) {
    return kiroModels;
  }
  try {
    const run = Bun.spawnSync(["kiro-cli", "chat", "--list-models", "--format", "json"], {
      timeout: LIST_TIMEOUT,
    });
    const parsed: unknown = JSON.parse(run.stdout.toString());
    const models = isObj(parsed) && Array.isArray(parsed["models"]) ? parsed["models"] : [];
    const ids = models
      .map((model: unknown) => txt(isObj(model) ? model["model_id"] : ""))
      .filter((id) => MODEL_NAME.test(id));
    if (ids.length) {
      kiroModels = ids;
    }
    return ids;
  } catch {
    return [];
  }
}

function modelsFor(name: string): string[] {
  if (name === "claude") {
    return CLAUDE_MODELS;
  }
  return name === "kiro" ? kiroModelList() : [];
}

/** Model names to suggest per installed CLI. It never starts one: a page load must not launch an agent. */
export const modelChoices = (): Record<string, string[]> =>
  Object.fromEntries(engines().map((name) => [name, modelsFor(name)]));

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

const POST_TIMEOUT_NOTE = "the posting agent did not finish";
const POST_TOOLS =
  "execute_bash,fs_read,@gitlab/get_merge_request,@gitlab/list_merge_requests,@gitlab/save_merge_request_review";
const posting = new Set<string>();

const postPrompt = (jid: string): string =>
  `Post the review comments of alphonse job ${jid}. The project is ${ROOT}; the job folder is .planning/alphonse/jobs/${jid}/. ` +
  "Read comments.md and job.json there (review.head_ref, review.base_ref, title). Find the one open merge request in this repo's GitLab project (see `git remote get-url origin`) whose source branch is review.head_ref, using the gitlab get_merge_request and list_merge_requests tools. " +
  "If none or more than one matches, post nothing and say why. Read the MR's existing discussions and skip any comment that is already posted. " +
  "Post the rest once, as one review, with the gitlab save_merge_request_review tool and method submit_review: one inline comment per `file:line` block (new_line), no approval. " +
  `Then write .planning/alphonse/jobs/${jid}/posted.md with a Markdown link to each posted note. Never approve, merge, push or edit code, and never post twice.`;

/** The Post comments click: a kiro run trusted for the posting tool and nothing else on GitLab. Without kiro, or on failure, the request stays and JOB queue shows it as a post row for a session. */
export async function postByAgent(jid: string): Promise<void> {
  const dir = join(STATE, "jobs", jid);
  const fail = (why: string): void => {
    audit("post-comments", jid, `left for a session: ${why}`);
    writeFileSync(
      join(dir, "post-requested.md"),
      `${readFileSync(join(dir, "post-requested.md"), "utf8")}${why}\n`,
    );
  };
  if (posting.has(jid)) {
    return;
  }
  posting.add(jid);
  try {
    const exe = enabledEngines().includes("kiro") ? Bun.which(ENGINES["kiro"] ?? "") : null;
    if (!exe) {
      fail("posting by agent needs kiro enabled in config.json and on PATH");
      return;
    }
    const done = await runAgent(
      "kiro",
      [exe, "chat", "--v3", "--no-interactive", `--trust-tools=${POST_TOOLS}`, postPrompt(jid)],
      null,
      {
        ...process.env,
        ALPHONSE_ROOT: ROOT,
      },
    );
    if (existsSync(join(dir, "posted.md"))) {
      audit("post-comments", jid, "posted");
    } else {
      fail(`${POST_TIMEOUT_NOTE}: ${(done.err || done.out).trim().slice(-ERROR_TAIL_CHARS)}`);
    }
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  } finally {
    posting.delete(jid);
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
  review: boolean,
): [string[], string | null] {
  if (engine === "claude") {
    const args = [
      exe, "-p", "--output-format", "json", "--append-system-prompt", system, "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--tools", "Read,Grep,Glob,Bash",
      "--allowedTools", `Bash(${me} standing:*)`, `Bash(${me} times)`, `Bash(${me} act:*)`, `Bash(${me} brief:*)`, `Bash(${me} note:*)`, `Bash(${me} edit:*)`, `Bash(${me} create:*)`,
      `Bash(${me} pipeline show)`, `Bash(${me} pipeline propose:*)`, `Bash(${me} pipeline clear)`, ...(review ? [] : ["Bash(git add*)", "Bash(git commit*)", "Bash(git push*)"]), "Read", "Grep", "Glob",
      ...(model ? ["--model", model] : []), ...(effort ? ["--effort", effort] : []), ...(session ? ["--resume", session] : []),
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

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;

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
  const [firstEnabled = "claude"] = enabledEngines();
  const engine = engine0 in ENGINES ? engine0 : firstEnabled;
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
  const extra = (tokens: number): Obj => ({ context_pct: Math.round((tokens * PERCENT) / window) });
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
    board === "review",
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
    countTurn(session, sid, tokens);
    // claude reports which model answered; that is how the board can show what "default" means.
    const [answeredModel = ""] = Object.keys(obj(parsed["modelUsage"]));
    return { answer: note(txt(parsed["result"])), session: sid, ...extra(tokens), ...(answeredModel ? { model: answeredModel } : {}) };
  } // oxfmt-ignore
  if (engine === "kiro") {
    const [sid, answer, error] = kiroResult(done.out);
    if (done.code || error || !answer) {
      if (session || seed) {
        saveKiroSession("");
      }
      return {
        error: (error || done.err.trim() || done.out.trim() || `kiro exited ${done.code}`).slice(
          -ERROR_TAIL_CHARS,
        ),
      };
    }
    saveKiroSession(sid);
    const tokens = used(answer);
    countTurn(session, sid, tokens);
    return { answer: note(answer.trim()), session: sid, ...extra(tokens) };
  }
  const text = done.out.replace(ANSI, "").trim();
  if (done.code || !text) {
    return {
      error: (done.err.replace(ANSI, "").trim() || text || `${engine} exited ${done.code}`).slice(
        -ERROR_TAIL_CHARS,
      ),
    };
  }
  const tokens = used(text);
  countTurn(session, session, tokens);
  return { answer: note(text), session, ...extra(tokens) };
}
