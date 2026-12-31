import { obj, parseObj, txt } from "../../lib/value.ts";
import { MAX_QUESTION_CHARS, tail, type Driver } from "./types.ts";

// eslint-disable-next-line no-control-regex -- matching escape codes is the point
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const plain = (text: string): string => text.replace(ANSI, "").trim();
const num = (value: unknown): number => (typeof value === "number" ? value : 0);

type Output = { answer: string; error: string; tokens: number; session: string };

function readOutput(out: string): Output {
  const result: Output = { answer: "", error: "", tokens: 0, session: "" };
  let main = "";
  let sawJson = false;
  const nonJson: string[] = [];
  for (const line of out.split("\n")) {
    if (!line.trim()) {
      continue;
    }
    const event = parseObj(line);
    if (!event || typeof event["type"] !== "string") {
      nonJson.push(line);
      continue;
    }
    sawJson = true;
    const session = txt(event["sessionID"]);
    if (session) {
      main ||= session;
      result.session ||= session;
    }
    const isMain = !session || !main || session === main;
    const type = event["type"];
    if (type === "text" && isMain) {
      result.answer = txt(obj(event["part"])["text"]);
    } else if (type === "error" && isMain) {
      const error = event["error"];
      result.error = typeof error === "string" ? error : JSON.stringify(error ?? event);
    } else if (type === "step_finish" && isMain) {
      const tokens = obj(obj(event["part"])["tokens"]);
      const cache = obj(tokens["cache"]);
      result.tokens +=
        num(tokens["input"]) +
        num(cache["read"]) +
        num(cache["write"]) +
        num(tokens["output"]) +
        num(tokens["reasoning"]);
    }
  }
  if (!sawJson) {
    result.answer = plain(out);
  } else if (!result.answer && nonJson.length) {
    result.answer = plain(nonJson.join("\n"));
  }
  return result;
}

export const opencode: Driver = {
  args({ exe, system, question, session, model, effort }) {
    const prompt = `${system}\n\nUser: ${question.slice(0, MAX_QUESTION_CHARS)}`;
    const canAppendEffort = model && effort && !model.includes("#");
    const pick = canAppendEffort ? `${model}#${effort}` : model;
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
  },
  parse(done, { session }) {
    const output = readOutput(done.out);
    if (done.code || output.error || !output.answer) {
      const why =
        output.error ||
        plain(done.err) ||
        output.answer ||
        plain(done.out) ||
        `opencode exited ${done.code}`;
      return { error: tail(why) };
    }
    return {
      answer: output.answer,
      session: output.session || session,
      ...(output.tokens ? { reported: output.tokens } : {}),
    };
  },
  // opencode prints no session id, but `--session` creates the one it is given
  freshSession: () => `alphonse-${crypto.randomUUID()}`,
};
