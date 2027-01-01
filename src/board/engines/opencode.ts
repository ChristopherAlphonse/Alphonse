import { opencodeSessions, opencodeStepTokens } from "../../job/runs.ts";
import { obj, parseObj, txt } from "../../lib/value.ts";
import { chatMessage, tail, type Driver } from "./types.ts";

// eslint-disable-next-line no-control-regex -- matching escape codes is the point
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const plain = (text: string): string => text.replace(ANSI, "").trim();

type Output = {
  answer: string;
  error: string;
  tokens: number;
  session: string;
  requests: number[];
};

/*
 * OpenCode 2.5.1 prints no compaction event. A conversation only grows, so a request smaller than
 * the one before it means a compaction. With no sizes to compare there is no telling.
 */
function mayHaveCompacted(requests: number[], lastRequest = 0): boolean {
  const hasFallen = requests.some((size, index) => size < (requests[index - 1] ?? lastRequest));
  return !requests.length || hasFallen;
}

function readOutput(out: string): Output {
  const result: Output = { answer: "", error: "", tokens: 0, session: "", requests: [] };
  const sessionOf = opencodeSessions();
  const nonJson: string[] = [];
  for (const line of out.split("\n")) {
    const event = parseObj(line);
    if (!event || typeof event["type"] !== "string") {
      nonJson.push(line);
      continue;
    }
    const { session, isMain } = sessionOf(event);
    if (!isMain) {
      continue;
    }
    result.session ||= session;
    if (event["type"] === "text") {
      result.answer = txt(obj(event["part"])["text"]);
    } else if (event["type"] === "error") {
      const error = event["error"];
      result.error = typeof error === "string" ? error : JSON.stringify(error ?? event);
    } else if (event["type"] === "step_finish") {
      const { input, cacheRead, cacheWrite, output } = opencodeStepTokens(event);
      const request = input + cacheRead + cacheWrite;
      result.tokens = request + output || result.tokens;
      if (request) {
        result.requests.push(request);
      }
    }
  }
  result.answer ||= plain(nonJson.join("\n"));
  return result;
}

export const opencode: Driver = {
  system: "message",
  args({ exe, system, question, session, model, effort }) {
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
        chatMessage({ system, question }),
      ],
      null,
    ];
  },
  parse(done, { session, lastRequest }) {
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
    const request = output.requests.at(-1);
    return {
      answer: output.answer,
      session: output.session || session,
      ...(output.tokens ? { reported: output.tokens } : {}),
      ...(request ? { request } : {}),
      ...(mayHaveCompacted(output.requests, lastRequest) ? { compacted: true } : {}),
    };
  },
  // `--session` creates the session it is given when none has that id
  freshSession: () => `alphonse-${crypto.randomUUID()}`,
};
