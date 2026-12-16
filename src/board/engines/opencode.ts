import { MAX_QUESTION_CHARS, tail, type Driver } from "./types.ts";

// eslint-disable-next-line no-control-regex -- matching escape codes is the point
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const plain = (text: string): string => text.replace(ANSI, "").trim();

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
        ...(pick ? ["--model", pick] : []),
        ...(session ? ["--session", session] : []),
        prompt,
      ],
      null,
    ];
  },
  parse(done, { session }) {
    const text = plain(done.out);
    if (done.code || !text) {
      return { error: tail(plain(done.err) || text || `opencode exited ${done.code}`) };
    }
    return { answer: text, session };
  },
  // opencode prints no session id, but `--session` creates the one it is given
  freshSession: () => `alphonse-${crypto.randomUUID()}`,
};
