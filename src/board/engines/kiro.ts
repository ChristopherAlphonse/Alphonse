import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isObj, obj, txt } from "../../lib/value.ts";
import { STATE } from "../../job/state.ts";
import { MAX_QUESTION_CHARS, tail, type Done, type Parsed, type Turn } from "./types.ts";

const sessionFile = (): string => join(STATE, "kiro-session");

/** The kiro session the chat last ended in, or "" when the last turn failed or none ran yet. */
export function storedSession(): string {
  try {
    return readFileSync(sessionFile(), "utf8").trim();
  } catch {
    return "";
  }
}

function saveSession(session: string): void {
  mkdirSync(STATE, { recursive: true });
  if (session) {
    writeFileSync(sessionFile(), `${session}\n`);
  } else {
    rmSync(sessionFile(), { force: true });
  }
}

type Finished = { session: string; answer: string; error: string };

function finishedRun(stdout: string): Finished | null {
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
      return {
        session: txt(data["sessionId"]),
        answer: ok ? text : "",
        error: ok ? "" : txt(data["finalText"] || data["status"]) || "kiro failed",
      };
    }
  }
  return null;
}

/**
 * Reads the last `runFinished` event of a kiro stream-json run. A finished run's session is
 * stored for the next turn; a failed run that had a conversation forgets the stored one.
 */
export function parseKiro(done: Done, state: { session: string; seed: string }): Parsed {
  const { session, answer, error } = finishedRun(done.out) ?? {
    session: "",
    answer: "",
    error: "",
  };
  const failed = done.code || error || !answer;
  if (failed) {
    const hadConversation = state.session || state.seed;
    if (hadConversation) {
      saveSession("");
    }
    return {
      error: tail(error || done.err.trim() || done.out.trim() || `kiro exited ${done.code}`),
    };
  }
  saveSession(session);
  return { answer: answer.trim(), counted: answer, session };
}

/** Argument list for `kiro-cli chat`: system and question go in one prompt argument, never on stdin. */
export const kiroArgs = ({ exe, system, question, session, model, effort }: Turn): string[] => [
  exe,
  "chat",
  "--v3",
  "--no-interactive",
  "--output-format",
  "stream-json",
  "--trust-tools=execute_bash,fs_read",
  ...(session ? ["--resume-id", session] : []),
  ...(model ? ["--model", model] : []),
  ...(effort ? ["--effort", effort] : []),
  `${system}\n\nUser: ${question.slice(0, MAX_QUESTION_CHARS)}`,
];
