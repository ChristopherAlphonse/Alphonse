import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { HTTP } from "../../lib/errors.ts";
import { formatJson } from "../../lib/json.ts";
import { txt } from "../../lib/value.ts";
import { snapshot } from "../../job/logic/snapshot.ts";
import { BASE_ORDER, pipeline } from "../../job/pipeline/pipeline.ts";
import { proposalSummary } from "../../job/pipeline/commands.ts";
import { earlierRunCount, listRuns, runDetail } from "../../job/runs.ts";
import { currentSessionStart, listSessions } from "../../job/sessions.ts";
import { ROOT, STATE, allJobs, auditLines } from "../../job/state.ts";
import { syncStatus, worktreeReport } from "../process/admin.ts";
import { compactSetting } from "../engines/compact.ts";
import { modelChoices } from "../engines/models.ts";
import { FRAME_PREFIX, mermaidLibrary, serveFrame, serveStatic, STATIC_PREFIX } from "./assets.ts";
import {
  BOARD_SPECS,
  DIFF_FILE,
  boardJobDiff,
  boardRoute,
  jobFile,
  type BoardSpec,
} from "./boards.ts";
import { chatTail } from "./chat.ts";
import { distStamp, rebuildDashboard } from "./dashboard.ts";
import { listDocs, readDoc } from "./docs.ts";
import { forbidden, jsonRes, notFound, revalidatable, send, type Reply } from "./http.ts";
import { favicon } from "./markup.ts";
import { servePage } from "./pages.ts";
import { auditSince, tickSince } from "./session-logs.ts";
import { sha, type Access } from "./security.ts";
import type { Ctx } from "./types.ts";
import { own } from "./util.ts";

const FAVICON_ROUTE = /^\/favicon-(?<board>[a-z]+)\.svg$/;
const TEXT = "text/plain; charset=utf-8";

type BoardGet = {
  board: string;
  spec: BoardSpec;
  ctx: Ctx;
  query: URLSearchParams;
  ifNoneMatch: string | null;
};

const PREFIXED: { prefix: string; serve: (name: string, access: Access) => Response }[] = [
  { prefix: STATIC_PREFIX, serve: serveStatic },
  { prefix: FRAME_PREFIX, serve: serveFrame },
];

const GET_API: Record<string, (ctx: Ctx) => Reply> = {
  "/api/sync": async (ctx) => jsonRes(HTTP.ok, await syncStatus(ctx.stale())),
  "/api/worktrees": async () => jsonRes(HTTP.ok, await worktreeReport()),
  "/api/boards": () =>
    jsonRes(
      HTTP.ok,
      JSON.stringify(Object.entries(BOARD_SPECS).map(([id, spec]) => ({ id, label: spec.label }))),
    ),
  "/api/chat": () => jsonRes(HTTP.ok, JSON.stringify(chatTail())),
  "/api/features": () => jsonRes(HTTP.ok, { mermaid: mermaidLibrary() !== null }),
  "/api/engines": () => jsonRes(HTTP.ok, modelChoices()),
  "/api/compact": () => jsonRes(HTTP.ok, compactSetting()),
  "/api/docs": () => jsonRes(HTTP.ok, JSON.stringify(listDocs())),
};

const TICK_LOG_LINES = 400;
const AUDIT_LINES = 300;

function tickLog(): string[] {
  const path = join(STATE, "loop.log");
  return existsSync(path)
    ? tickSince(readFileSync(path, "utf8").split("\n"), currentSessionStart()).slice(
        -TICK_LOG_LINES,
      )
    : [];
}

const QUERY_API: Record<string, (query: URLSearchParams) => Reply> = {
  "/api/runs": (query) => jsonRes(HTTP.ok, JSON.stringify(listRuns(query.get("job") ?? ""))),
  "/api/run": (query) => {
    const run = runDetail(query.get("id") ?? "");
    return run ? jsonRes(HTTP.ok, JSON.stringify(run)) : notFound();
  },
  "/api/doc": (query) => {
    const doc = readDoc(query.get("name") ?? "");
    return doc ? jsonRes(HTTP.ok, JSON.stringify(doc)) : notFound();
  },
  "/api/sessions": () =>
    jsonRes(HTTP.ok, JSON.stringify({ sessions: listSessions(), earlierRuns: earlierRunCount() })),
  "/api/tick-log": () => jsonRes(HTTP.ok, JSON.stringify(tickLog())),
  "/api/audit": (query) => {
    const job = query.get("job") ?? "";
    const lines = auditSince(auditLines(), currentSessionStart()).filter(
      (line) => !job || line["job"] === job,
    );
    return jsonRes(HTTP.ok, JSON.stringify(lines.slice(-AUDIT_LINES)));
  },
};

function stages({ board, ifNoneMatch }: BoardGet): Response {
  const comp = pipeline(ROOT);
  const custom = Object.keys(BASE_ORDER)
    .flatMap((workflow) => Object.values(comp[workflow]?.custom ?? {}))
    .filter((stage) => stage["workflow"] === board);
  const body = formatJson({
    order: comp[board]?.order ?? [],
    custom: Object.fromEntries(
      custom.map((stage) => [
        txt(stage["id"]),
        { label: stage["label"] ?? null, blurb: stage["brief"] || stage["label"] || null },
      ]),
    ),
    proposal: proposalSummary(),
  });
  return revalidatable(body, ifNoneMatch);
}

function jobs({ spec, ctx, ifNoneMatch }: BoardGet): Response {
  rebuildDashboard();
  const body = JSON.stringify(allJobs().filter(spec.pick).map(snapshot));
  return revalidatable(body, ifNoneMatch, {
    "X-Dist": distStamp(),
    ...(ctx.stale() ? { "X-Board-Stale": "1" } : {}),
  });
}

function file({ board, query }: BoardGet): Response {
  const jid = query.get("job") ?? "";
  const name = query.get("name") ?? "";
  if (name === DIFF_FILE) {
    const diff = boardJobDiff(board, jid);
    return diff === null ? notFound() : send(HTTP.ok, diff, TEXT, { "X-Base": sha(diff) });
  }
  const path = jobFile(board, jid, name);
  if (!path) {
    return notFound();
  }
  const data = readFileSync(path);
  return send(HTTP.ok, data, TEXT, { "X-Base": sha(data) });
}

const BOARD_GET: Record<string, (req: BoardGet) => Response> = { stages, jobs, file };

function serveFavicon(board: string, dot: boolean, access: Access): Response {
  return access.hostOk ? send(HTTP.ok, favicon(board, { dot }), "image/svg+xml") : forbidden();
}

export function handleGet(ctx: Ctx, req: Request, access: Access): Reply {
  const url = new URL(req.url);
  const path = url.pathname;
  const query = url.searchParams;
  if (path === "/") {
    return servePage(ctx, query, access);
  }
  const icon = FAVICON_ROUTE.exec(path)?.groups;
  if (icon) {
    return serveFavicon(icon["board"] ?? "", query.get("dot") === "1", access);
  }
  const prefixed = PREFIXED.find(({ prefix }) => path.startsWith(prefix));
  if (prefixed) {
    return prefixed.serve(path.slice(prefixed.prefix.length), access);
  }
  if (!access.trusted) {
    return forbidden();
  }
  const queried = own(QUERY_API, path);
  if (queried) {
    return queried(query);
  }
  const route = own(GET_API, path);
  if (route) {
    return route(ctx);
  }
  const { board, kind } = boardRoute(path);
  const spec = own(BOARD_SPECS, board);
  const boardGet = own(BOARD_GET, kind);
  const ifNoneMatch = req.headers.get("if-none-match");
  return spec && boardGet ? boardGet({ board, spec, ctx, query, ifNoneMatch }) : notFound();
}
