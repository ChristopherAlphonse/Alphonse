import { appendFileSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { Refused } from "../../lib/errors.ts";
import { pyDumps, writePrivate } from "../../lib/json.ts";
import { type Obj, parseObj } from "../../lib/value.ts";
import { cmdPipeline, proposalSummary } from "../../job/pipeline/commands.ts";
import { ROOT, asHuman } from "../../job/state.ts";

const BOARD_STATE = join(ROOT, ".planning", "alphonse-board");
const CHAT_LOG = join(BOARD_STATE, "chat.jsonl");
const CHAT_SHOWN = 200;
const CHAT_MAX_BYTES = 1_000_000;
const PRIVATE_MODE = 0o600;

const logLines = (): string[] => readFileSync(CHAT_LOG, "utf8").split("\n").filter(Boolean);

export function chatAppend(entry: Obj): void {
  try {
    mkdirSync(BOARD_STATE, { recursive: true });
    appendFileSync(CHAT_LOG, `${pyDumps(entry)}\n`, { mode: PRIVATE_MODE });
    if (statSync(CHAT_LOG).size > CHAT_MAX_BYTES) {
      writePrivate(CHAT_LOG, `${logLines().slice(-CHAT_SHOWN).join("\n")}\n`);
    }
  } catch (error) {
    console.error(`chat log not saved: ${String(error)}`);
  }
}

function parseLine(line: string): Obj[] {
  try {
    const entry = parseObj(line);
    return entry ? [entry] : [];
  } catch {
    return [];
  }
}

export function chatTail(): Obj[] {
  try {
    return logLines().slice(-CHAT_SHOWN).flatMap(parseLine);
  } catch {
    return [];
  }
}

const refusal = (error: Refused): string =>
  `Not applied: ${error.message.replace(/^refused: /, "") || "the board refused it"}. The change is still waiting under Pipeline change.`;

/** In Act mode the user's choice of mode is the click: apply the change the agent just proposed, as the board. */
export function applyForAct(): string {
  if (!proposalSummary()) {
    return "";
  }
  const lines: string[] = [];
  const log = console.log;
  console.log = (...parts: unknown[]) => void lines.push(parts.join(" "));
  try {
    asHuman(() => cmdPipeline("apply"));
  } catch (error) {
    if (error instanceof Refused) {
      return refusal(error);
    }
    throw error;
  } finally {
    console.log = log;
  }
  const bullets = lines
    .join("\n")
    .trim()
    .split("\n")
    .map((line) => `- ${line}`);
  return `Applied. The pipeline is now:\n${bullets.join("\n")}`;
}
