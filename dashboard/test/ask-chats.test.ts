import { afterAll, afterEach, beforeEach, expect, spyOn, test } from "bun:test";

const globals = globalThis as Record<string, unknown>;
// The chat transport imports the board poller, which registers page listeners while it loads.
globals["window"] = { addEventListener: () => null, matchMedia: () => ({ matches: false }) };
globals["document"] = {
  addEventListener: () => null,
  getElementById: () => ({ textContent: "" }),
  querySelector: () => null,
};
// The render modules import each other; loading file.ts first is an order that initialises them all.
await import("../render/file.ts");
const { ask, askState, openChat } = await import("../ask/store.ts");
const { requestAnswer } = await import("../ask/transport.ts");
const { BOARD_DEFINITIONS } = await import("../board/boards.ts");
const { isRecord } = await import("../store/payloads.ts");
const { state } = await import("../store/state.ts");

type Sent = { board: string; job: string; session: string };
type Reply = Record<string, unknown>;

let sent: Sent[] = [];
let answerWith: (body: Sent) => Reply | Promise<Reply> = () => ({});

function open(board: string, job: string | null): void {
  state.activeBoardId = board;
  const boardView = state.viewsByBoardId.get(board);
  if (boardView) {
    boardView.openId = job;
  }
}

async function say(board: string, job: string | null): Promise<string> {
  open(board, job);
  await requestAnswer("hi");
  return sent.at(-1)?.session ?? "nothing sent";
}

const fetchStub = spyOn(globalThis, "fetch");

beforeEach(() => {
  sent = [];
  answerWith = ({ board, job }) => ({ answer: "ok", session: `${board}:${job}`, context_pct: 10 });
  for (const id of ["build", "review"]) {
    const definition = BOARD_DEFINITIONS[id];
    if (!definition) {
      throw new Error(`no board ${id}`);
    }
    state.viewsByBoardId.set(id, {
      definition: { ...definition, id, label: id },
      jobs: [],
      openId: null,
      filter: "all",
      zoomOverride: null,
      payloadSignature: "",
      session: "",
      builtInStages: [],
      proposal: null,
    });
  }
  const answer = async (path: unknown, options?: { body?: unknown }) => {
    if (path !== "/api/ask") {
      throw new Error("offline");
    }
    const body: unknown = JSON.parse(String(options?.body));
    const { board, id, session } = isRecord(body) ? body : {};
    const message = { board: String(board), job: String(id), session: String(session) };
    sent.push(message);
    return Response.json(await answerWith(message));
  };
  fetchStub.mockImplementation(Object.assign(answer, { preconnect: fetch.preconnect }));
  ask.pickEngine("claude");
});

afterEach(() => {
  state.viewsByBoardId.clear();
  state.activeBoardId = null;
  fetchStub.mockReset();
});

afterAll(() => {
  fetchStub.mockRestore();
  delete globals["window"];
  delete globals["document"];
});

test("each job on a board resumes its own session, and no open job is a chat of its own", async () => {
  expect(await say("build", "ACME-1")).toBe("");
  expect(await say("build", "ACME-2")).toBe("");
  expect(await say("build", null)).toBe("");
  expect(await say("build", "ACME-1")).toBe("build:ACME-1");
  expect(await say("build", "ACME-2")).toBe("build:ACME-2");
  expect(await say("build", null)).toBe("build:");
});

test("the same job id on another board is another chat", async () => {
  await say("build", "ACME-1");
  expect(await say("review", "ACME-1")).toBe("");
  expect(await say("review", "ACME-1")).toBe("review:ACME-1");
});

test("a reply that arrives after the user opens another job stays with the job that asked", async () => {
  answerWith = ({ board, job }) => {
    open("build", "ACME-2");
    return { answer: "ok", session: `${board}:${job}`, context_pct: 10 };
  };
  await say("build", "ACME-1");
  expect(openChat()).toEqual({ session: "", contextPct: null });
  expect(await say("build", "ACME-1")).toBe("build:ACME-1");
});

test("the context gauge follows the open job", async () => {
  await say("build", "ACME-1");
  expect(openChat().contextPct).toBe(10);
  open("build", "ACME-2");
  expect(openChat().contextPct).toBeNull();
  open("build", "ACME-1");
  expect(openChat().contextPct).toBe(10);
});

test("an error that drops the session starts the next message in a new chat", async () => {
  await say("build", "ACME-1");
  answerWith = () => ({ error: "gone", session: "" });
  expect(await say("build", "ACME-1")).toBe("build:ACME-1");
  expect(openChat()).toEqual({ session: "", contextPct: null });
  expect(await say("build", "ACME-1")).toBe("");
});

test("any other error keeps the session", async () => {
  await say("build", "ACME-1");
  answerWith = () => ({ error: "busy" });
  await say("build", "ACME-1");
  expect(await say("build", "ACME-1")).toBe("build:ACME-1");
});

test("switching the engine clears every chat", async () => {
  await say("build", "ACME-1");
  await say("review", null);
  ask.pickEngine("kiro");
  expect(askState().chats).toEqual({});
  expect(await say("build", "ACME-1")).toBe("");
  expect(await say("review", null)).toBe("");
});
