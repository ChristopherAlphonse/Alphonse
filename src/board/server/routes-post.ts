import { HTTP, Refused } from "../../lib/errors.ts";
import { type Obj, isObj, txt } from "../../lib/value.ts";
import { ACTIONS } from "../../job/commands/board.ts";
import { clearPreviousSessions } from "../../job/runs.ts";
import { asHuman, audit } from "../../job/state.ts";
import { removeWorktree, runSync } from "../process/admin.ts";
import { compactSetting, isCompactPct, saveCompact } from "../engines/compact.ts";
import { ask } from "../engines/ask.ts";
import { postByAgent } from "../engines/post.ts";
import { openPrByBoard } from "../engines/open-pr.ts";
import { BOARD_SPECS, boardRoute } from "./boards.ts";
import { applyForAct, chatAppend } from "./chat.ts";
import { badRequest, EMPTY, jsonRes, notFound, type Reply } from "./http.ts";
import { postSave } from "./save.ts";
import type { Ctx, PostReq } from "./types.ts";
import { own, str } from "./util.ts";

const MAX_BODY = 65_536;
const ISO_SECONDS = "YYYY-MM-DDTHH:MM:SS".length;
const SAVE_KIND = "save";
const CHAT_BAR_ONLY_ACTS = true;

const contentLength = (req: Request): number => Number(req.headers.get("content-length") || 0);

async function postAsk({ body, jid }: PostReq): Promise<Response> {
  const out = await ask({
    board: str(body, "board"),
    jid,
    question: str(body, "question"),
    session: str(body, "session"),
    engine: str(body, "engine"),
    model: str(body, "model"),
    effort: str(body, "effort"),
    doc: str(body, "doc"),
    act: CHAT_BAR_ONLY_ACTS,
    boards: Object.keys(BOARD_SPECS),
  });
  if (!out["error"]) {
    out["answer"] = `${txt(out["answer"])}\n\n${applyForAct()}`.trim();
  }
  chatAppend({
    ts: new Date().toISOString().slice(0, ISO_SECONDS),
    board: str(body, "board"),
    job: jid,
    question: str(body, "question"),
    mode: "act",
    answer: out["answer"] ?? "",
    error: out["error"] ?? "",
  });
  return jsonRes(HTTP.ok, out);
}

const POST_API: Record<string, (req: PostReq) => Reply> = {
  "/api/worktrees/remove": async ({ body }) =>
    jsonRes(HTTP.ok, await removeWorktree(str(body, "path"))),
  "/api/sync/run": async ({ ctx }) =>
    jsonRes(HTTP.ok, await runSync(ctx.stale, ctx.startBoard, ctx.shutdown)),
  "/api/compact": ({ body }) => {
    const { on, at } = body;
    const isValidAt = at === undefined || isCompactPct(at);
    if (typeof on !== "boolean" || !isValidAt) {
      return badRequest();
    }
    saveCompact(at === undefined ? { on } : { on, at });
    return jsonRes(HTTP.ok, compactSetting());
  },
  "/api/ask": postAsk,
  "/api/sessions/clear": () => jsonRes(HTTP.ok, { removed: clearPreviousSessions() }),
};

function recordOutcome(path: string, jid: string, outcome: string, detail: string): void {
  asHuman(() => audit(outcome, jid, `${path.split("/").pop()}: ${detail}`));
}

function runAction(path: string, action: (jid: string, body: Obj) => void, req: PostReq): Response {
  try {
    asHuman(() => action(req.jid, req.body));
  } catch (error) {
    if (error instanceof Refused) {
      console.error(`board request ${path} refused: ${error.message}`);
      recordOutcome(path, req.jid, "refused", error.message);
      return jsonRes(HTTP.conflict, { error: error.message });
    }
    console.error(`board request ${path} failed: ${String(error)}`);
    recordOutcome(path, req.jid, "failed", String(error));
    return jsonRes(HTTP.serverError, EMPTY);
  }
  return jsonRes(HTTP.ok, EMPTY);
}

async function readBody(req: Request): Promise<Obj | null> {
  const length = contentLength(req);
  const isAcceptableLength = Number.isInteger(length) && length >= 0 && length <= MAX_BODY;
  if (!isAcceptableLength) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse((await req.text()) || EMPTY);
    return isObj(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function postBoardAction(path: string, post: PostReq): Response {
  const { board, kind } = boardRoute(path);
  if (!own(BOARD_SPECS, board)) {
    return notFound();
  }
  if (kind === SAVE_KIND) {
    return postSave(board, post.jid, post.body);
  }
  const action = own(ACTIONS, kind);
  if (!action) {
    return notFound();
  }
  const reply = runAction(path, action, post);
  const isCommentPostAccepted = kind === "postcomments" && reply.status === HTTP.ok;
  if (isCommentPostAccepted) {
    void postByAgent(post.jid);
  }
  if (kind === "openpr" && reply.status === HTTP.ok) {
    void openPrByBoard(post.jid);
  }
  return reply;
}

export async function handlePost(ctx: Ctx, req: Request, path: string): Promise<Response> {
  if (contentLength(req) > MAX_BODY) {
    return jsonRes(HTTP.tooLarge, EMPTY);
  }
  const body = await readBody(req);
  const jid = body?.["id"] ?? "";
  if (!body || typeof jid !== "string") {
    return badRequest();
  }
  const post = { ctx, body, jid };
  const route = own(POST_API, path);
  return route ? route(post) : postBoardAction(path, post);
}
