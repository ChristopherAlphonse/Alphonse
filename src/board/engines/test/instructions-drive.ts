import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { askPrompt } from "../../../job/commands/board.ts";
import { STATE } from "../../../job/state.ts";
import { formatJson } from "../../../lib/json.ts";
import { txt } from "../../../lib/value.ts";
import { ask, type AskRequest } from "../ask.ts";
import { estimate, saveCompact } from "../compact.ts";

type Reply = {
  session: string;
  answer?: string;
  compacts?: "yes";
  fails?: "yes";
  sizes?: "none";
  seconds?: number;
};

const FIRST_PROMPT = 5000;
const PROMPT_GROWTH = 100;
const PROMPT_AFTER_COMPACTION = 1000;
const MARKER = "The alphonse skill is in ";
const capture = process.env["FAKE_MESSAGES"] ?? "";
let prompt = FIRST_PROMPT;

const lines = (events: object[]) => events.map((event) => JSON.stringify(event)).join("\n");

const REPLIES: Record<string, (reply: Reply) => string> = {
  kiro: ({ session, answer = "ok", compacts, fails }) =>
    lines([
      ...(compacts
        ? [{ type: "sessionUpdate", data: { update: { sessionUpdate: "compaction_update" } } }]
        : []),
      fails
        ? { type: "runError", data: { sessionId: session, stage: "prompt", message: "broke" } }
        : {
            type: "runFinished",
            data: { status: "success", finalText: answer, sessionId: session },
          },
    ]),
  opencode: ({ session, answer = "ok", compacts, fails, sizes }) => {
    prompt = compacts ? PROMPT_AFTER_COMPACTION : prompt + PROMPT_GROWTH;
    const part = sizes === "none" ? {} : { tokens: { input: prompt, output: 1 } };
    return lines(
      fails
        ? [{ type: "error", sessionID: session, error: "broke" }]
        : [
            { type: "text", sessionID: session, part: { text: answer } },
            { type: "step_finish", sessionID: session, part },
          ],
    );
  },
};

const messages = (): string[] =>
  readFileSync(capture, "utf8")
    .split("\0")
    .slice(0, -1)
    .map((message) => message.trimStart());

async function turn(engine: string, reply: Reply, request: Partial<AskRequest> = {}) {
  writeFileSync(capture, "");
  process.env["FAKE_REPLY"] = REPLIES[engine]?.(reply) ?? "";
  process.env["FAKE_SECONDS"] = String(reply.seconds ?? 0);
  const result = await ask({
    board: "build",
    jid: "ACME-1",
    question: "next?",
    session: reply.session,
    engine,
    model: "",
    effort: "",
    act: true,
    boards: ["build", "review"],
    ...request,
  });
  const sent = messages();
  return {
    copies: sent.map((message) => message.split(MARKER).length - 1),
    jobs: sent.map((message) => /looking at (?:job|review) (\S+)\./.exec(message)?.[1] ?? ""),
    lengths: sent.map((message) => message.length),
    replaces: sent.map((message) => message.includes("replace any earlier ones")),
    seeded: sent.map((message) => message.includes("Summary of the earlier chat:")),
    resumes: readFileSync(`${capture}.sessions`, "utf8")
      .split("\n")
      .slice(-1 - sent.length, -1),
    result,
  };
}

const NEW = { session: "" };

async function chats(engine: string) {
  const on = (reply: Reply, request?: Partial<AskRequest>) => turn(engine, reply, request);
  const three = { session: `${engine}-three` };
  const jobA = { session: `${engine}-a` };
  const jobB = { session: `${engine}-b` };
  const compacted = { session: `${engine}-compacted` };
  const act = { session: `${engine}-act` };
  const rule = { session: `${engine}-rule` };
  const board = { session: `${engine}-board` };
  const failed = { session: `${engine}-failed` };
  const moved = { session: `${engine}-moved` };
  const busy = { session: `${engine}-busy` };
  const standing = join(STATE, "standing.md");
  const out: Record<string, unknown> = {
    three: [await on(three, NEW), await on(three), await on(three)],
    twoJobs: [
      await on(jobA, NEW),
      await on(jobB, { ...NEW, jid: "ACME-2" }),
      await on(jobA),
      await on(jobB, { jid: "ACME-2" }),
    ],
    compacted: [
      await on(compacted, NEW),
      await on({ ...compacted, compacts: "yes" }),
      await on(compacted),
      await on(compacted),
    ],
    act: [
      await on(act, { ...NEW, act: false }),
      await on(act, { act: false }),
      await on(act),
      await on(act),
      await on(act, { act: false }),
    ],
    board: [await on(board, NEW), await on(board, { board: "review" })],
    failed: [
      await on(failed, NEW),
      await on({ ...failed, fails: "yes" }),
      await on(failed),
      await on(failed),
    ],
    unknown: [await on({ session: `${engine}-never-seen` })],
    moved: [
      await on(moved, NEW),
      await on({ session: `${engine}-elsewhere` }, { session: moved.session }),
      await on({ session: `${engine}-elsewhere` }),
    ],
  };
  const beforeRule = [await on(rule, NEW), await on(rule)];
  writeFileSync(standing, "- never touch infra/\n");
  out["rule"] = [...beforeRule, await on(rule), await on(rule)];
  const beforeBusy = await on(busy, NEW);
  const slow = on({ session: `${engine}-slow`, seconds: 1 }, NEW);
  const refused = await ask({
    board: "build",
    jid: "ACME-1",
    question: "now?",
    session: busy.session,
    engine,
    model: "",
    effort: "",
    act: true,
    boards: ["build"],
  });
  await slow;
  out["busy"] = [beforeBusy, await on(busy)];
  out["refused"] = refused;
  return out;
}

const config = (over: object) =>
  writeFileSync(
    join(STATE, "config.json"),
    formatJson({ engines: ["kiro", "opencode"], sandbox: { enabled: false }, ...over }),
  );

const LONG_ANSWER_CHARS = 4000;
const LONG_ANSWER = "a".repeat(LONG_ANSWER_CHARS);
const SPARE_TOKENS = 500;
const HALVES = 2;
const DEFAULT_PCT = 50;

async function kiroCompaction() {
  const limit = estimate(askPrompt("ACME-1", { act: true }).fixed) + SPARE_TOKENS;
  config({ compact_window: limit * HALVES });
  saveCompact({ on: true, at: DEFAULT_PCT });
  const chatA = { session: "compact-a" };
  const chatB = { session: "compact-b" };
  const first = [
    await turn("kiro", chatA, NEW),
    await turn("kiro", chatB, { ...NEW, jid: "ACME-2" }),
    await turn("kiro", { ...chatA, answer: LONG_ANSWER }),
  ];
  const fresh = { session: "compact-a2" };
  return {
    window: limit * HALVES,
    longAnswer: LONG_ANSWER.length,
    first,
    restarted: await turn("kiro", fresh, chatA),
    after: [await turn("kiro", fresh), await turn("kiro", chatB, { jid: "ACME-2" })],
  };
}

mkdirSync(STATE, { recursive: true });
config({ auto_compact: false });
const out: Record<string, unknown> = {
  kiro: await chats("kiro"),
};
writeFileSync(join(STATE, "standing.md"), "");
out["opencode"] = await chats("opencode");
const unsized = { session: "opencode-unsized", sizes: "none" } as const;
out["unsized"] = [await turn("opencode", unsized, NEW), await turn("opencode", unsized)];
out["compaction"] = await kiroCompaction();
console.log(txt(JSON.stringify(out)));
