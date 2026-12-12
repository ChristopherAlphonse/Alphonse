import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { BoardStart } from "./lifecycle.ts";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join, resolve, sep } from "node:path";
import { HTTP, Refused } from "../lib/errors.ts";
import { pyDumps, writePrivate } from "../lib/json.ts";
import { type Obj, isObj, parseObj, txt } from "../lib/value.ts";
import { ACTIONS } from "../job/board.ts";
import { editAllowed } from "../job/commands/notes.ts";
import { BASE_ORDER, pipeline } from "../job/pipeline.ts";
import { proposalSummary, cmdPipeline } from "../job/pipecmd.ts";
import { snapshot } from "../job/logic/snapshot.ts";
import { ROOT, SKILL_DIR, allJobs, asHuman, jobdir, type Job } from "../job/state.ts";
import { removeWorktree, runSync, syncStatus, worktreeReport } from "./admin.ts";
import { ask, compactSetting, modelChoices, postByAgent, setAutoCompact } from "./engines.ts";
import { spawnSync } from "node:child_process";

const DASH_DIR = join(SKILL_DIR, "dashboard");
const DIST_DIR = join(DASH_DIR, "dist");
const BOARD_STATE = join(ROOT, ".planning", "alphonse-board");
const CHAT_LOG = join(BOARD_STATE, "chat.jsonl");
const CHAT_SHOWN = 200;
const CHAT_MAX_BYTES = 1_000_000;
const MAX_BODY = 65_536;
const MAX_LIBRARY = 20_000_000;
const BUILD_TIMEOUT_MS = 5000;
const PRIVATE_MODE = 0o600;
const TMP_SUFFIX_BYTES = 6;
const NEVER_FAILED = 0n;
const ISO_SECONDS = "YYYY-MM-DDTHH:MM:SS".length;
const STATIC_PREFIX = "/static/";
const FRAME_PREFIX = "/frame/";
const EMPTY = "{}";
const HTML = "text/html; charset=utf-8";
const JS = "text/javascript";
const JSON_TYPE = "application/json";
const COOKIE = "alphonse-board";
const TO_ROOT =
  '<!doctype html><meta http-equiv="refresh" content="0;url=/"><a href="/">Open the board</a>';
const SCRIPT_NAME = /^[a-z0-9][a-z0-9-]*\.js$/;
const STYLE_NAME = /^styles\/[a-z0-9][a-z0-9-]*\.css$/;
const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
// Mermaid's SVG needs inline styles.
const FRAME_CSP =
  "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; sandbox allow-scripts";
const FRAME_HEADERS = { "Content-Security-Policy": FRAME_CSP, "X-Frame-Options": "SAMEORIGIN" };
const FRAME_FILES: Record<string, { dir: string; type: string }> = {
  "mermaid.html": { dir: DASH_DIR, type: HTML },
  "mermaid-frame.js": { dir: DIST_DIR, type: JS },
};
const STALE_META = '<span id="meta">restart the board: its code changed since it started</span>';
type BoardSpec = { label: string; pick: (job: Job) => boolean };
const BOARD_SPECS: Record<string, BoardSpec> = {
  build: { label: "Feature", pick: (job) => !job.review && !job.prove },
  review: { label: "Audit", pick: (job) => Boolean(job.review) },
  prove: { label: "Acceptance", pick: (job) => Boolean(job.prove) },
};
const FAVICON_ROUTE = /^\/favicon-(?<board>[a-z]+)\.svg$/;
const BOARD_ROUTE = /^\/api\/(?<board>[a-z]+)\/(?<kind>[a-z]+)$/;
const SAVE_KIND = "save";
const GLYPH: Record<string, [string, string]> = {
  alphonse: ["#e8e8e8", '<path d="M5 18V9l5 3V9l5 3V6h4v12z"/>'],
  build: ["#7aa7ff", '<path d="M12 5l7 4-7 4-7-4zM5 13l7 4 7-4"/>'],
  review: ["#6fd7a8", '<circle cx="11" cy="11" r="4.5"/><path d="M14.5 14.5L19 19"/>'],
  prove: ["#e6a8ff", '<path d="M5 12.5l4.5 4.5L19 7.5"/>'],
};

export const secrets = { session: "", code: "" };
export const lastRequest = { at: Date.now() };

const sha = (bytes: string | Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");
const eq = (left: string, right: string): boolean =>
  left.length === right.length && timingSafeEqual(Buffer.from(left), Buffer.from(right));
const esc = (text: string): string =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
export const token = (size: number): string => randomBytes(size).toString("base64url");
const own = <Value>(table: Record<string, Value>, key: string): Value | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

function favicon(board: string, dot: boolean): string {
  const [color, glyph] = GLYPH[board] ?? GLYPH["alphonse"] ?? ["", ""];
  const stroke = `fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"`;
  const badge = dot
    ? '<circle cx="19" cy="5" r="4" fill="#f0c36b" stroke="#161616" stroke-width="1.2"/>'
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#161616"/><g ${stroke}>${glyph}</g>${badge}</svg>`;
}

function mermaidLibrary(): string | null {
  const mermaidPath = process.env["ALPHONSE_MERMAID"] ?? "";
  try {
    const full = resolve(mermaidPath.replace(/^~(?=$|\/)/, process.env["HOME"] ?? "~"));
    return mermaidPath &&
      full.endsWith(".js") &&
      statSync(full).isFile() &&
      statSync(full).size <= MAX_LIBRARY
      ? full
      : null;
  } catch {
    return null;
  }
}

function distStamp(): string {
  try {
    const files = [...new Bun.Glob("*.js").scanSync(DIST_DIR)]
      .map((file) => join(DIST_DIR, file))
      .concat(
        [...new Bun.Glob("*.css").scanSync(join(DASH_DIR, "styles"))].map((file) =>
          join(DASH_DIR, "styles", file),
        ),
        join(DASH_DIR, "index.html"),
      );
    return String(
      files
        .map((file) => statSync(file, { bigint: true }).mtimeNs)
        .reduce((newest, mtime) => (mtime > newest ? mtime : newest)),
    );
  } catch {
    return "";
  }
}

let failedAt = NEVER_FAILED;
let rebuilding = false;
/** Regenerate dist/ when a .ts is newer. The committed dist is the fallback, so this never throws. */
export function rebuildDashboard(): void {
  if (rebuilding) {
    return;
  }
  rebuilding = true;
  const warn = (message: string): void =>
    console.error(`dashboard: ${message}; serving the committed dist`);
  try {
    const srcs = [...new Bun.Glob("*.ts").scanSync(DASH_DIR)];
    const newest = srcs.reduce(
      (latest, file) =>
        statSync(join(DASH_DIR, file), { bigint: true }).mtimeNs > latest
          ? statSync(join(DASH_DIR, file), { bigint: true }).mtimeNs
          : latest,
      NEVER_FAILED,
    );
    const distStale = srcs.some((file) => {
      const out = join(DIST_DIR, file.replace(/\.ts$/, ".js"));
      return !existsSync(out) || statSync(join(DASH_DIR, file)).mtimeMs > statSync(out).mtimeMs;
    });
    if (!distStale || failedAt === newest) {
      return;
    }
    failedAt = newest;
    const result = spawnSync(process.execPath, [join(SKILL_DIR, "scripts", "build-dashboard.ts")], {
      cwd: DASH_DIR,
      encoding: "utf8",
      timeout: BUILD_TIMEOUT_MS,
    });
    if (result.error || result.status) {
      warn(`rebuild failed (${(result.stderr.trim().split("\n").at(-1) ?? "") || "no output"})`);
      return;
    }
    failedAt = NEVER_FAILED;
  } catch (error) {
    warn(`cannot compare sources with dist/ (${String(error)})`);
  } finally {
    rebuilding = false;
  }
}

function chatAppend(entry: Obj): void {
  try {
    mkdirSync(BOARD_STATE, { recursive: true });
    appendFileSync(CHAT_LOG, `${pyDumps(entry)}\n`, { mode: PRIVATE_MODE });
    if (statSync(CHAT_LOG).size > CHAT_MAX_BYTES) {
      writePrivate(
        CHAT_LOG,
        `${readFileSync(CHAT_LOG, "utf8").split("\n").filter(Boolean).slice(-CHAT_SHOWN).join("\n")}\n`,
      );
    }
  } catch (error) {
    console.error(`chat log not saved: ${String(error)}`);
  }
}

function chatTail(): Obj[] {
  try {
    return readFileSync(CHAT_LOG, "utf8")
      .split("\n")
      .filter(Boolean)
      .slice(-CHAT_SHOWN)
      .flatMap((line) => {
        try {
          const entry = parseObj(line);
          return entry ? [entry] : [];
        } catch {
          return [];
        }
      });
  } catch {
    return [];
  }
}

/** In Act mode the user's choice of mode is the click: apply the change the agent just proposed, as the board. */
function applyForAct(): string {
  if (!proposalSummary()) {
    return "";
  }
  const lines: string[] = [];
  const log = console.log;
  console.log = (...parts: unknown[]) => void lines.push(parts.join(" "));
  try {
    asHuman(() => cmdPipeline("apply"));
  } catch (error) {
    if (error instanceof Refused) {
      return `Not applied: ${error.message.replace(/^refused: /, "") || "the board refused it"}. The change is still waiting under Pipeline change.`;
    }
    throw error;
  } finally {
    console.log = log;
  }
  return `Applied. The pipeline is now:\n${lines
    .join("\n")
    .trim()
    .split("\n")
    .map((line) => `- ${line}`)
    .join("\n")}`;
}

const jsonRes = (code: number, body: Obj | string, extra: Record<string, string> = {}): Response =>
  send(code, typeof body === "string" ? body : pyDumps(body), JSON_TYPE, extra);

function send(
  code: number,
  body: string | Uint8Array,
  ctype = JSON_TYPE,
  extra: Record<string, string> = {},
): Response {
  const headers: Record<string, string> = {
    "Content-Type": ctype,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    ...extra,
  };
  if (ctype.startsWith("text/html")) {
    headers["Content-Security-Policy"] = CSP;
  }
  return new Response(body, { status: code, headers });
}

const jobFile = (board: string, jid: string, name: string): string | null => {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(jid)) {
    return null;
  }
  try {
    const pick = own(BOARD_SPECS, board)?.pick;
    if (!pick || !allJobs().some((job) => job.id === jid && pick(job))) {
      return null;
    }
    const dir = resolve(jobdir(jid));
    const path = resolve(dir, name);
    return path.startsWith(dir + sep) && path.endsWith(".md") && statSync(path).isFile()
      ? path
      : null;
  } catch {
    return null;
  }
};

const str = (body: Obj, key: string): string => (typeof body[key] === "string" ? body[key] : "");

function postSave(board: string, jid: string, body: Obj): Response {
  const path = jobFile(board, jid, str(body, "name"));
  const { text, base } = body;
  if (!path) {
    return jsonRes(HTTP.notFound, EMPTY);
  }
  if (typeof text !== "string" || typeof base !== "string") {
    return jsonRes(HTTP.badRequest, EMPTY);
  }
  try {
    const old = readFileSync(path);
    if (!eq(sha(old), base)) {
      return jsonRes(HTTP.conflict, { error: "changed" });
    }
    if (!editAllowed(old.toString("utf8"), text)) {
      return jsonRes(HTTP.unprocessable, { error: "guarded" });
    }
    const tmp = join(resolve(path, ".."), `.edit-${token(TMP_SUFFIX_BYTES)}`);
    writeFileSync(tmp, text);
    renameSync(tmp, path);
    return jsonRes(HTTP.ok, { base: sha(text) });
  } catch {
    return jsonRes(HTTP.serverError, EMPTY);
  }
}

export type Ctx = {
  port: number;
  shutdown: () => void;
  stale: () => boolean;
  startBoard: () => Promise<BoardStart | null>;
};

type Reply = Response | Promise<Response>;
type Access = { hostOk: boolean; sessionOk: boolean };
type BoardGet = { board: string; spec: BoardSpec; ctx: Ctx; query: URLSearchParams };
type PostReq = { ctx: Ctx; body: Obj; jid: string };

const forbidden = (): Response => jsonRes(HTTP.forbidden, EMPTY);
const notFound = (): Response => jsonRes(HTTP.notFound, EMPTY);
const badRequest = (): Response => jsonRes(HTTP.badRequest, EMPTY);

function servePage(ctx: Ctx, query: URLSearchParams, access: Access): Response {
  if (!access.hostOk) {
    return forbidden();
  }
  const given = query.get("c") ?? "";
  // The page moves itself to "/", not a 303: a redirect from a link opened by a script or a
  // DevTools-driven browser counts as cross-site, so Chrome would hold back the SameSite=Strict cookie.
  if (given && secrets.code && eq(given, secrets.code)) {
    return send(HTTP.ok, TO_ROOT, HTML, {
      "Set-Cookie": `${COOKIE}-${ctx.port}=${secrets.session}; HttpOnly; SameSite=Strict; Path=/`,
    });
  }
  if (!access.sessionOk) {
    return forbidden();
  }
  if (query.has("c")) {
    return send(HTTP.ok, TO_ROOT, HTML);
  }
  const name = esc(basename(ROOT));
  const page = readFileSync(join(DASH_DIR, "index.html"), "utf8")
    .replace("<title>Alphonse</title>", () => `<title>${name}</title>`)
    .replace("<b>Alphonse</b>", () => `<b>${name}</b>`);
  return send(
    HTTP.ok,
    ctx.stale() ? page.replace('<span id="meta">connecting</span>', () => STALE_META) : page,
    HTML,
  );
}

function serveStatic(name: string, access: Access): Response {
  if (!(access.hostOk && access.sessionOk)) {
    return forbidden();
  }
  const style = join(DASH_DIR, name);
  if (STYLE_NAME.test(name) && existsSync(style)) {
    return send(HTTP.ok, readFileSync(style), "text/css");
  }
  const script = join(DIST_DIR, name);
  return SCRIPT_NAME.test(name) && existsSync(script)
    ? send(HTTP.ok, readFileSync(script), JS)
    : forbidden();
}

// No cookie in the sandboxed frame, so only the Host check guards these; none holds anything private.
function serveFrame(name: string, access: Access): Response {
  if (!access.hostOk) {
    return forbidden();
  }
  if (name === "mermaid.js") {
    const lib = mermaidLibrary();
    return lib ? send(HTTP.ok, readFileSync(lib), JS, FRAME_HEADERS) : notFound();
  }
  const file = own(FRAME_FILES, name);
  return file
    ? send(HTTP.ok, readFileSync(join(file.dir, name)), file.type, FRAME_HEADERS)
    : notFound();
}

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
};

const BOARD_GET: Record<string, (req: BoardGet) => Response> = {
  stages: ({ board }) => {
    const comp = pipeline(ROOT);
    const custom = Object.keys(BASE_ORDER)
      .flatMap((workflow) => Object.values(comp[workflow]?.custom ?? {}))
      .filter((stage) => stage["workflow"] === board);
    return jsonRes(HTTP.ok, {
      order: comp[board]?.order ?? [],
      custom: Object.fromEntries(
        custom.map((stage) => [
          txt(stage["id"]),
          { label: stage["label"] ?? null, blurb: stage["brief"] || stage["label"] || null },
        ]),
      ),
      proposal: proposalSummary(),
    });
  },
  jobs: ({ spec, ctx }) => {
    rebuildDashboard();
    return jsonRes(HTTP.ok, JSON.stringify(allJobs().filter(spec.pick).map(snapshot)), {
      "X-Dist": distStamp(),
      ...(ctx.stale() ? { "X-Board-Stale": "1" } : {}),
    });
  },
  file: ({ board, query }) => {
    const path = jobFile(board, query.get("job") ?? "", query.get("name") ?? "");
    if (!path) {
      return notFound();
    }
    const data = readFileSync(path);
    return send(HTTP.ok, data, "text/plain; charset=utf-8", { "X-Base": sha(data) });
  },
};

async function postAsk({ body, jid }: PostReq): Promise<Response> {
  const out = await ask(
    str(body, "board"),
    jid,
    str(body, "question"),
    str(body, "session"),
    str(body, "engine"),
    str(body, "model"),
    str(body, "effort"),
    true, // the board's chat bar only acts; there is no read-only chat mode
    Object.keys(BOARD_SPECS),
  );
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
    if (typeof body["on"] !== "boolean") {
      return badRequest();
    }
    setAutoCompact(body["on"]);
    return jsonRes(HTTP.ok, compactSetting());
  },
  "/api/ask": postAsk,
};

function runAction(path: string, action: (jid: string, body: Obj) => void, req: PostReq): Response {
  try {
    asHuman(() => action(req.jid, req.body));
  } catch (error) {
    if (error instanceof Refused) {
      console.error(`board request ${path} refused: ${error.message}`);
      return jsonRes(HTTP.conflict, { error: error.message });
    }
    console.error(`board request ${path} failed: ${String(error)}`);
    return jsonRes(HTTP.serverError, EMPTY);
  }
  return jsonRes(HTTP.ok, EMPTY);
}

function handleGet(ctx: Ctx, url: URL, access: Access, trusted: boolean): Reply {
  const path = url.pathname;
  const query = url.searchParams;
  if (path === "/") {
    return servePage(ctx, query, access);
  }
  const icon = FAVICON_ROUTE.exec(path)?.groups;
  if (icon) {
    return access.hostOk
      ? send(HTTP.ok, favicon(icon["board"] ?? "", query.get("dot") === "1"), "image/svg+xml")
      : forbidden();
  }
  const prefixed = PREFIXED.find(({ prefix }) => path.startsWith(prefix));
  if (prefixed) {
    return prefixed.serve(path.slice(prefixed.prefix.length), access);
  }
  if (!trusted) {
    return forbidden();
  }
  const route = own(GET_API, path);
  if (route) {
    return route(ctx);
  }
  const { board = "", kind = "" } = BOARD_ROUTE.exec(path)?.groups ?? {};
  const spec = own(BOARD_SPECS, board);
  const boardRoute = own(BOARD_GET, kind);
  return spec && boardRoute ? boardRoute({ board, spec, ctx, query }) : notFound();
}

async function readBody(req: Request): Promise<Obj | null> {
  const length = Number(req.headers.get("content-length") || 0);
  if (!Number.isInteger(length) || length < 0 || length > MAX_BODY) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse((await req.text()) || EMPTY);
    return isObj(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function handlePost(ctx: Ctx, req: Request, path: string): Promise<Response> {
  if (Number(req.headers.get("content-length") || 0) > MAX_BODY) {
    return jsonRes(HTTP.tooLarge, EMPTY);
  }
  const body = await readBody(req);
  const jid = body?.["id"] ?? "";
  if (!body || typeof jid !== "string") {
    return badRequest();
  }
  const post = { ctx, body, jid };
  const route = own(POST_API, path);
  if (route) {
    return route(post);
  }
  const { board = "", kind = "" } = BOARD_ROUTE.exec(path)?.groups ?? {};
  if (!own(BOARD_SPECS, board)) {
    return notFound();
  }
  if (kind === SAVE_KIND) {
    return postSave(board, jid, body);
  }
  const action = own(ACTIONS, kind);
  if (!action) {
    return notFound();
  }
  const reply = runAction(path, action, post);
  if (kind === "postcomments" && reply.status === HTTP.ok) {
    void postByAgent(jid);
  }
  return reply;
}

export function handler(ctx: Ctx): (req: Request) => Reply {
  return (req) => {
    lastRequest.at = Date.now();
    const url = new URL(req.url);
    const hostOk = [`127.0.0.1:${ctx.port}`, `localhost:${ctx.port}`].includes(
      req.headers.get("host") ?? "",
    );
    const cookie =
      new Bun.CookieMap(req.headers.get("cookie") ?? "").get(`${COOKIE}-${ctx.port}`) ?? "";
    const sessionOk = Boolean(cookie && secrets.session) && eq(cookie, secrets.session);
    const trusted = hostOk && sessionOk && req.headers.get("x-alphonse") === "1";
    if (req.method === "GET") {
      return handleGet(ctx, url, { hostOk, sessionOk }, trusted);
    }
    return req.method === "POST" && trusted ? handlePost(ctx, req, url.pathname) : forbidden();
  };
}
