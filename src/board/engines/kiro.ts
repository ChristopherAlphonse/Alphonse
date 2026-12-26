import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { replaceFile } from "../../lib/plain-file.ts";
import { join } from "node:path";
import { isObj, obj, txt } from "../../lib/value.ts";
import { STATE } from "../../job/state.ts";
import { MAX_QUESTION_CHARS, tail, type Done, type Driver, type Parsed } from "./types.ts";

const sessionFile = (): string => join(STATE, "kiro-session");

function loadSession(): string {
  try {
    return readFileSync(sessionFile(), "utf8").trim();
  } catch {
    return "";
  }
}

function saveSession(session: string): void {
  mkdirSync(STATE, { recursive: true });
  if (session) {
    replaceFile(sessionFile(), `${session}\n`);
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

function parse(done: Done, state: { session: string; seed: string }): Parsed {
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

export const kiro: Driver = {
  args: ({ exe, system, question, session, model, effort }) => [
    [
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
    ],
    null,
  ],
  parse,
  storedSession: loadSession,
};
