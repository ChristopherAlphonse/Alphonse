import { obj, parseObj, txt, type Obj } from "../../lib/value.ts";
import { chatMessage, tail, type Done, type Driver, type Parsed } from "./types.ts";

type Finished = { session: string; answer: string; error: string };

const RUN_ENDS: Record<string, (data: Obj) => Finished> = {
  runFinished: (data) => {
    const ok = data["status"] === "success";
    const text = txt(data["finalText"]);
    return {
      session: txt(data["sessionId"]),
      answer: ok ? text : "",
      error: ok ? "" : text || txt(data["status"]) || "kiro failed",
    };
  },
  runError: (data) => ({
    session: txt(data["sessionId"]),
    answer: "",
    error: txt(data["message"]) || "kiro failed",
  }),
};

/** Any status counts, as one may still be running when the run ends. */
const isCompaction = (event: Obj): boolean =>
  obj(obj(event["data"])["update"])["sessionUpdate"] === "compaction_update";

function parse(done: Done): Parsed {
  const events = done.out
    .split("\n")
    .map(parseObj)
    .filter((event) => event !== null);
  const end = events.findLast((event) => txt(event["type"]) in RUN_ENDS);
  const { session, answer, error } = RUN_ENDS[txt(end?.["type"])]?.(obj(end?.["data"])) ?? {
    session: "",
    answer: "",
    error: "",
  };
  const failed = done.code || error || !answer;
  if (failed) {
    return {
      error: tail(error || done.err.trim() || done.out.trim() || `kiro exited ${done.code}`),
      // Kiro documents no exit code for a session it cannot resume, so any failed run drops it.
      dropSession: true,
    };
  }
  return {
    answer: answer.trim(),
    counted: answer,
    session,
    ...(events.some(isCompaction) ? { compacted: true } : {}),
  };
}

export const kiro: Driver = {
  system: "message",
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
      chatMessage({ system, question }),
    ],
    null,
  ],
  parse,
};
