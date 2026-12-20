import { type Obj, txt } from "../../lib/value.ts";
import { askSystem } from "../../job/commands/board.ts";
import { listDocs } from "../server/docs.ts";
import { ROOT } from "../../job/state.ts";
import {
  compactLimits,
  compactSetting,
  contextPct,
  countTurn,
  estimate,
  tokensOf,
} from "./compact.ts";
import { kiroArgs, parseKiro, storedSession } from "./kiro.ts";
import { EFFORTS, ENGINES, MODEL_NAME, enabledEngines } from "./registry.ts";
import { AuthBlocked, Busy, runAgent } from "./run.ts";

const CHEAPEST = { model: "claude-haiku-5.5", effort: "low" };
const NO_DEFAULTS = { model: "", effort: "" };
const SUMMARY_MAX = 6000;
const COMPACTED = "Compacted the earlier chat to keep it fast. A summary of it carried over.";
const SUMMARIZE =
  "Summarise this conversation so a new session can continue it: the goal, decisions made, job ids and files involved, and anything still open. Plain text, under 400 words. Do not run any tools.";

export const chatKey = { value: "" };

type Chosen = { engine: string; exe: string; model: string; effort: string };

export type AskRequest = {
  board: string;
  jid: string;
  question: string;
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
  const [firstEnabled = "kiro"] = enabledEngines();
  const engine = picked in ENGINES ? picked : firstEnabled;
  if (!enabledEngines().includes(engine)) {
    return {
      error: `${engine} is not enabled. Add it to \`engines\` in .planning/alphonse/config.json.`,
    };
  }
  const cheap = act ? CHEAPEST : NO_DEFAULTS;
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

async function summaryOf(request: AskRequest, engine: string): Promise<string> {
  const summary = await ask({
    ...request,
    question: SUMMARIZE,
    engine,
    model: CHEAPEST.model,
    effort: CHEAPEST.effort,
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
  let session = storedSession();
  const { at, window } = compactLimits();
  const isOverCompactLimit =
    !request.summarizing &&
    session &&
    compactSetting().auto_compact &&
    (tokensOf(session) ?? 0) >= at;
  const seed = isOverCompactLimit ? await summaryOf(request, engine) : "";
  if (seed) {
    session = "";
  }
  const system =
    askSystem(jid, { board, act, doc }) + (seed ? `\n\nSummary of the earlier chat:\n${seed}` : "");
  const args = kiroArgs({
    exe,
    system,
    question,
    session,
    model,
    effort: EFFORTS.includes(effort) ? effort : "",
  });
  let done;
  try {
    done = await runAgent({ source: "chat", harness: engine, job: jid }, args, {
      ...process.env,
      ALPHONSE_ROOT: ROOT,
      ALPHONSE_CHAT_KEY: chatKey.value,
    });
  } catch (error) {
    return agentError(engine, error);
  }
  const parsed = parseKiro(done, { session, seed });
  if ("error" in parsed) {
    return parsed;
  }
  const { answer, session: sid, counted } = parsed;
  const tokens = (tokensOf(session) ?? estimate(system)) + estimate(question) + estimate(counted);
  countTurn(session, sid, tokens);
  return {
    answer: seed ? `${COMPACTED}\n\n${answer}` : answer,
    context_pct: contextPct(tokens, window),
  };
}
