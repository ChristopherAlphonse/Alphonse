import { realpathSync } from "node:fs";
import { join } from "node:path";
import { type Obj, txt } from "../../lib/value.ts";
import { askSystem } from "../../job/commands/board.ts";
import { listDocs } from "../server/docs.ts";
import { READ_ONLY_REVIEWS } from "../../job/logic/workflow.ts";
import { ROOT, SKILL_DIR } from "../../job/state.ts";
import { claude } from "./claude.ts";
import {
  compactLimits,
  compactSetting,
  contextPct,
  countTurn,
  estimate,
  tokensOf,
} from "./compact.ts";
import { kiro } from "./kiro.ts";
import { opencode } from "./opencode.ts";
import { EFFORTS, ENGINES, MODEL_NAME, enabledEngines } from "./registry.ts";
import { AuthBlocked, Busy, runAgent } from "./run.ts";
import type { Driver } from "./types.ts";

const CHEAPEST: Record<string, { model: string; effort: string }> = {
  claude: { model: "haiku", effort: "low" },
  kiro: { model: "claude-haiku-5.5", effort: "low" },
};
const NO_DEFAULTS = { model: "", effort: "" };
const SUMMARY_MAX = 6000;
const COMPACTED = "Compacted the earlier chat to keep it fast. A summary of it carried over.";
const SESSION_DROPPED =
  "This chat could not continue, so your next message starts a new chat without the earlier messages.";
const SUMMARIZE =
  "Summarise this conversation so a new session can continue it: the goal, decisions made, job ids and files involved, and anything still open. Plain text, under 400 words. Do not run any tools.";

const DRIVERS: Record<string, Driver> = { claude, opencode, kiro };

export const chatKey = { value: "" };

type Chosen = { engine: string; exe: string; model: string; effort: string };

export type AskRequest = {
  board: string;
  jid: string;
  question: string;
  session: string;
  engine: string;
  model: string;
  effort: string;
  act: boolean;
  boards: string[];
  summarizing?: boolean;
  doc?: string;
};

function choose({
  engine: picked,
  model: pickedModel,
  effort: pickedEffort,
  act,
}: AskRequest): Chosen | { error: string } {
  const [firstEnabled = "claude"] = enabledEngines();
  const engine = picked in ENGINES ? picked : firstEnabled;
  if (!enabledEngines().includes(engine)) {
    return {
      error: `${engine} is not enabled. Add it to \`engines\` in .planning/alphonse/config.json.`,
    };
  }
  const cheap = act ? (CHEAPEST[engine] ?? NO_DEFAULTS) : NO_DEFAULTS;
  const model = pickedModel || cheap.model;
  const effort = pickedEffort || cheap.effort;
  const exe = Bun.which(ENGINES[engine] ?? "");
  if (!exe) {
    return { error: `${ENGINES[engine]} was not found on PATH` };
  }
  if (model && !MODEL_NAME.test(model)) {
    return { error: `bad model name '${model}'` };
  }
  return { engine, exe, model, effort };
}

function agentError(engine: string, error: unknown): Obj {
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

async function summaryOf(request: AskRequest, engine: string, session: string): Promise<string> {
  const cheap = CHEAPEST[engine] ?? NO_DEFAULTS;
  const summary = await ask({
    ...request,
    question: SUMMARIZE,
    session,
    engine,
    model: cheap.model,
    effort: cheap.effort,
    act: false,
    summarizing: true,
  });
  return txt(summary["answer"]).trim().slice(0, SUMMARY_MAX);
}

export async function ask(request: AskRequest): Promise<Obj> {
  const { board, jid, question, boards, act } = request;
  const doc = listDocs().some((entry) => entry.name === request.doc) ? (request.doc ?? "") : "";
  if (!boards.includes(board)) {
    return { error: `no board '${board}'` };
  }
  const chosen = choose(request);
  if ("error" in chosen) {
    return chosen;
  }
  const { engine, exe, model, effort } = chosen;
  const driver = DRIVERS[engine] ?? opencode;
  let session = request.session;
  const { at, window } = compactLimits();
  const isOverCompactLimit =
    !request.summarizing &&
    session &&
    compactSetting().auto_compact &&
    (tokensOf(session) ?? 0) >= at;
  const seed = isOverCompactLimit ? await summaryOf(request, engine, session) : "";
  if (seed) {
    session = "";
  }
  session ||= driver.freshSession?.() ?? "";
  const system =
    askSystem(jid, { board, act, doc }) + (seed ? `\n\nSummary of the earlier chat:\n${seed}` : "");
  const [args, stdin] = driver.args({
    exe,
    me: realpathSync(join(SKILL_DIR, "bin", "job")),
    system,
    question,
    session,
    model,
    effort: EFFORTS.includes(effort) ? effort : "",
    review: READ_ONLY_REVIEWS.has(board),
  });
  let done;
  try {
    done = await runAgent({ source: "chat", harness: engine, job: jid }, args, stdin, {
      ...process.env,
      ALPHONSE_ROOT: ROOT,
      ALPHONSE_CHAT_KEY: chatKey.value,
    });
  } catch (error) {
    return agentError(engine, error);
  }
  const parsed = driver.parse(done, { session });
  if ("error" in parsed) {
    const mustDropSession = parsed.dropSession && session;
    return mustDropSession
      ? { error: `${parsed.error}\n\n${SESSION_DROPPED}`, session: "" }
      : { error: parsed.error };
  }
  const { answer, session: sid, reported, counted = answer, model: answered } = parsed;
  const tokens =
    reported || (tokensOf(session) ?? estimate(system)) + estimate(question) + estimate(counted);
  countTurn(session, sid, tokens);
  return {
    answer: seed ? `${COMPACTED}\n\n${answer}` : answer,
    session: sid,
    context_pct: contextPct(tokens, window),
    ...(answered ? { model: answered } : {}),
  };
}
