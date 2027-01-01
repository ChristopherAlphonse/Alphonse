import { realpathSync } from "node:fs";
import { join } from "node:path";
import { promptRefusal } from "../../lib/compat.ts";
import { type Obj, txt } from "../../lib/value.ts";
import { askPrompt, type AskPrompt } from "../../job/commands/board.ts";
import { listDocs } from "../server/docs.ts";
import { READ_ONLY_REVIEWS } from "../../job/logic/workflow.ts";
import { ROOT, SKILL_DIR } from "../../job/state.ts";
import { claude } from "./claude.ts";
import {
  type Chat,
  chatOf,
  compactLimits,
  compactSetting,
  contextPct,
  countTurn,
  estimate,
  forgetChat,
  forgetInstructions,
} from "./compact.ts";
import { kiro } from "./kiro.ts";
import { opencode } from "./opencode.ts";
import { EFFORTS, ENGINES, MODEL_NAME, enabledEngines } from "./registry.ts";
import { AuthBlocked, Busy, runAgent } from "./run.ts";
import { chatMessage, type Driver } from "./types.ts";

const CHEAPEST: Record<string, { model: string; effort: string }> = {
  claude: { model: "haiku", effort: "low" },
  kiro: { model: "claude-haiku-5.5", effort: "low" },
};
const NO_DEFAULTS = { model: "", effort: "" };
const SUMMARY_MAX = 6000;
const REPLACES = "These instructions replace any earlier ones in this chat.\n\n";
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
  const program = ENGINES[engine] ?? "";
  const refusal = promptRefusal(program);
  const exe = Bun.which(program);
  if (refusal || !exe) {
    return { error: refusal ?? `${program} was not found on PATH` };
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

const hashOf = (text: string): string => Bun.hash(text).toString();

/*
 * Sending the instructions twice only costs tokens, and a chat without them has lost its limits. So
 * they go again unless the chat is known to hold this exact text. The summary turn needs none.
 */
function systemFor(
  driver: Driver,
  prompt: AskPrompt,
  { session, summarizing }: Pick<AskRequest, "session" | "summarizing">,
): { system: string; sendsFixed: boolean } {
  if (driver.system === "flag") {
    return { system: prompt.whole, sendsFixed: true };
  }
  const isHeld = chatOf(session)?.instructions === hashOf(prompt.fixed);
  if (summarizing || isHeld) {
    return { system: prompt.turn, sendsFixed: false };
  }
  return {
    system: `${session ? REPLACES : ""}${prompt.fixed}\n\n${prompt.turn}`,
    sendsFixed: true,
  };
}

function estimateTurn(
  driver: Driver,
  chat: Chat | undefined,
  sent: { system: string; question: string },
): number {
  return driver.system === "flag"
    ? (chat?.tokens ?? estimate(sent.system)) + estimate(sent.question)
    : (chat?.tokens ?? 0) + estimate(chatMessage(sent));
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
    (chatOf(session)?.tokens ?? 0) >= at;
  const seed = isOverCompactLimit ? await summaryOf(request, engine, session) : "";
  if (seed) {
    session = "";
  }
  const prompt = askPrompt(jid, { board, act, doc });
  const { system: instructions, sendsFixed } = systemFor(driver, prompt, {
    session,
    summarizing: request.summarizing ?? false,
  });
  const system = instructions + (seed ? `\n\nSummary of the earlier chat:\n${seed}` : "");
  const chat = chatOf(session);
  session ||= driver.freshSession?.() ?? "";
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
    const hasRun = !(error instanceof Busy || error instanceof AuthBlocked);
    if (hasRun) {
      forgetInstructions(session);
    }
    return agentError(engine, error);
  }
  const parsed = driver.parse(done, { session, lastRequest: chat?.request });
  if ("error" in parsed) {
    forgetInstructions(session);
    const mustDropSession = parsed.dropSession && session;
    if (!mustDropSession) {
      return { error: parsed.error };
    }
    // After a failed summary the caller goes on with this session, and still needs its size.
    if (!request.summarizing) {
      forgetChat(session);
    }
    return { error: `${parsed.error}\n\n${SESSION_DROPPED}`, session: "" };
  }
  const { answer, session: sid, reported, counted = answer, model: answered } = parsed;
  const tokens = reported || estimateTurn(driver, chat, { system, question }) + estimate(counted);
  const held = sendsFixed ? hashOf(prompt.fixed) : chat?.instructions;
  const mayHaveLostThem = parsed.compacted || (!sendsFixed && sid !== session);
  countTurn(request.session, sid, {
    tokens,
    request: parsed.request,
    instructions: mayHaveLostThem ? undefined : held,
  });
  return {
    answer: seed ? `${COMPACTED}\n\n${answer}` : answer,
    session: sid,
    context_pct: contextPct(tokens, window),
    ...(answered ? { model: answered } : {}),
  };
}
