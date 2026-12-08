// The board's HTTP server: pages, static files, sessions, the JSON API. Ported from bin/board (Phase 5).
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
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
import { editAllowed } from "../job/commands.ts";
import { BASE_ORDER, pipeline } from "../job/pipeline.ts";
import { proposalSummary, cmdPipeline } from "../job/pipecmd.ts";
import { snapshot } from "../job/logic.ts";
import { ROOT, SKILL_DIR, allJobs, asHuman, jobdir, type Job } from "../job/state.ts";
import { removeWorktree, runSync, syncStatus, worktreeReport } from "./admin.ts";
import { ask, compactSetting, modelChoices, setAutoCompact } from "./engines.ts";
import { spawnSync } from "node:child_process";

const DASH_DIR = join(SKILL_DIR, "dashboard");
const DIST_DIR = join(DASH_DIR, "dist");
const BOARD_STATE = join(ROOT, ".planning", "alphonse-board");
const CHAT_LOG = join(BOARD_STATE, "chat.jsonl");
const CHAT_SHOWN = 200;
const CHAT_MAX_BYTES = 1_000_000;
const MAX_BODY = 64 * 1024;
const MAX_LIBRARY = 20_000_000;
const COOKIE = "alphonse-board";
const TO_ROOT =
  '<!doctype html><meta http-equiv="refresh" content="0;url=/"><a href="/">Open the board</a>';
const SCRIPT_NAME = /^[a-z0-9][a-z0-9-]*\.js$/;
const STATIC_CSS: Record<string, string> = { "dashboard.css": "text/css" };
const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
// Mermaid's SVG needs inline styles.
const FRAME_CSP =
  "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; sandbox allow-scripts";
const FRAME_HEADERS = { "Content-Security-Policy": FRAME_CSP, "X-Frame-Options": "SAMEORIGIN" };
const FRAME_FILES: Record<string, [string, string]> = {
  "mermaid.html": [DASH_DIR, "text/html; charset=utf-8"],
  "mermaid-frame.js": [DIST_DIR, "text/javascript"],
};
const STALE_META = '<span id="meta">restart the board: its code changed since it started</span>';
const BOARD_SPECS: Record<string, [string, (j: Job) => boolean]> = {
  build: ["Feature", (j) => !j.review && !j.prove],
  review: ["Audit", (j) => Boolean(j.review)],
  prove: ["Acceptance", (j) => Boolean(j.prove)],
};
const GLYPH: Record<string, [string, string]> = {
  alphonse: ["#e8e8e8", '<path d="M5 18V9l5 3V9l5 3V6h4v12z"/>'],
  build: ["#7aa7ff", '<path d="M12 5l7 4-7 4-7-4zM5 13l7 4 7-4"/>'],
  review: ["#6fd7a8", '<circle cx="11" cy="11" r="4.5"/><path d="M14.5 14.5L19 19"/>'],
  prove: ["#e6a8ff", '<path d="M5 12.5l4.5 4.5L19 7.5"/>'],
};

export const secrets = { session: "", code: "" };
export const lastRequest = { at: Date.now() };

const sha = (b: string | Uint8Array): string => createHash("sha256").update(b).digest("hex");
const eq = (a: string, b: string): boolean =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const esc = (s: string): string =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
export const token = (n: number): string => randomBytes(n).toString("base64url");

function favicon(board: string, dot: boolean): string {
  const [color, glyph] = GLYPH[board] ?? GLYPH["alphonse"] ?? ["", ""];
  const stroke = `fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"`;
  const badge = dot
    ? '<circle cx="19" cy="5" r="4" fill="#f0c36b" stroke="#161616" stroke-width="1.2"/>'
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#161616"/><g ${stroke}>${glyph}</g>${badge}</svg>`;
}

/** The mermaid.min.js named by ALPHONSE_MERMAID, or null. Diagrams stay plain code until one is set. */
function mermaidLibrary(): string | null {
  const p = process.env["ALPHONSE_MERMAID"] ?? "";
  try {
    const full = resolve(p.replace(/^~(?=$|\/)/, process.env["HOME"] ?? "~"));
    return p &&
      full.endsWith(".js") &&
      statSync(full).isFile() &&
      statSync(full).size <= MAX_LIBRARY
      ? full
      : null;
  } catch {
    return null;
  }
}

/** Changes whenever a file the page loads changes, so an open tab knows to reload. */
function distStamp(): string {
  try {
    const files = [...new Bun.Glob("*.js").scanSync(DIST_DIR)]
      .map((f) => join(DIST_DIR, f))
      .concat(join(DASH_DIR, "dashboard.css"), join(DASH_DIR, "index.html"));
    return String(
      files.map((f) => statSync(f, { bigint: true }).mtimeNs).reduce((a, b) => (b > a ? b : a)),
    );
  } catch {
    return "";
  }
}

let failedAt = 0n;
let rebuilding = false;
/** Regenerate dist/ when a .ts is newer. The committed dist is the fallback, so this never throws. */
export function rebuildDashboard(): void {
  if (rebuilding) {
    return;
  }
  rebuilding = true;
  const warn = (m: string): void => console.error(`dashboard: ${m}; serving the committed dist`);
  try {
    const srcs = [...new Bun.Glob("*.ts").scanSync(DASH_DIR)];
    const newest = srcs.reduce(
      (m, f) =>
        statSync(join(DASH_DIR, f), { bigint: true }).mtimeNs > m
          ? statSync(join(DASH_DIR, f), { bigint: true }).mtimeNs
          : m,
      0n,
    );
    const stale_ = srcs.some((f) => {
      const out = join(DIST_DIR, f.replace(/\.ts$/, ".js"));
      return !existsSync(out) || statSync(join(DASH_DIR, f)).mtimeMs > statSync(out).mtimeMs;
    });
    if (!stale_ || failedAt === newest) {
      return;
    }
    failedAt = newest;
    const r = spawnSync(process.execPath, [join(SKILL_DIR, "scripts", "build-dashboard.ts")], {
      cwd: DASH_DIR,
      encoding: "utf8",
      timeout: 5000,
    });
    if (r.error || r.status) {
      return warn(`rebuild failed (${(r.stderr.trim().split("\n").at(-1) ?? "") || "no output"})`);
    }
    failedAt = 0n;
  } catch (e) {
    warn(`cannot compare sources with dist/ (${String(e)})`);
  } finally {
    rebuilding = false;
  }
}

function chatAppend(entry: Obj): void {
  try {
    mkdirSync(BOARD_STATE, { recursive: true });
    appendFileSync(CHAT_LOG, `${pyDumps(entry)}\n`, { mode: 0o600 });
    if (statSync(CHAT_LOG).size > CHAT_MAX_BYTES) {
      writePrivate(
        CHAT_LOG,
        `${readFileSync(CHAT_LOG, "utf8").split("\n").filter(Boolean).slice(-CHAT_SHOWN).join("\n")}\n`,
      );
    }
  } catch (e) {
    console.error(`chat log not saved: ${String(e)}`);
  }
}

function chatTail(): Obj[] {
  try {
    return readFileSync(CHAT_LOG, "utf8")
      .split("\n")
      .filter(Boolean)
      .slice(-CHAT_SHOWN)
      .flatMap((l) => {
        try {
          const o = parseObj(l);
          return o ? [o] : [];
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
  console.log = (...a: unknown[]) => void lines.push(a.join(" "));
  try {
    asHuman(() => cmdPipeline("apply"));
  } catch (e) {
    if (e instanceof Refused) {
      return `Not applied: ${e.message.replace(/^refused: /, "") || "the board refused it"}. The change is still waiting under Pipeline change.`;
    }
    throw e;
  } finally {
    console.log = log;
  }
  return `Applied. The pipeline is now:\n${lines
    .join("\n")
    .trim()
    .split("\n")
    .map((l) => `- ${l}`)
    .join("\n")}`;
}

const jsonRes = (code: number, body: Obj | string, extra: Record<string, string> = {}): Response =>
  send(code, typeof body === "string" ? body : pyDumps(body), "application/json", extra);

function send(
  code: number,
  body: string | Uint8Array,
  ctype = "application/json",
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
    const pick = BOARD_SPECS[board]?.[1];
    if (!pick || !allJobs().some((j) => j.id === jid && pick(j))) {
      return null;
    }
    const dir = resolve(jobdir(jid));
    const p = resolve(dir, name);
    return p.startsWith(dir + sep) && p.endsWith(".md") && statSync(p).isFile() ? p : null;
  } catch {
    return null;
  }
};

const str = (body: Obj, k: string): string => (typeof body[k] === "string" ? body[k] : "");

function postSave(board: string, jid: string, body: Obj): Response {
  const p = jobFile(board, jid, str(body, "name"));
  const { text, base } = body;
  if (!p) {
    return jsonRes(HTTP.notFound, "{}");
  }
  if (typeof text !== "string" || typeof base !== "string") {
    return jsonRes(HTTP.badRequest, "{}");
  }
  try {
    const old = readFileSync(p);
    if (!eq(sha(old), base)) {
      return jsonRes(HTTP.conflict, { error: "changed" });
    }
    if (!editAllowed(old.toString("utf8"), text)) {
      return jsonRes(HTTP.unprocessable, { error: "guarded" });
    }
    const tmp = join(resolve(p, ".."), `.edit-${token(6)}`);
    writeFileSync(tmp, text);
    renameSync(tmp, p);
    return jsonRes(HTTP.ok, { base: sha(text) });
  } catch {
    return jsonRes(HTTP.serverError, "{}");
  }
}

export type Ctx = {
  port: number;
  shutdown: () => void;
  stale: () => boolean;
  startBoard: () => Promise<[number, number, string] | null>;
};

export function handler(ctx: Ctx): (req: Request) => Promise<Response> {
  return async (req) => {
    lastRequest.at = Date.now();
    const u = new URL(req.url);
    const hostOk = [`127.0.0.1:${ctx.port}`, `localhost:${ctx.port}`].includes(
      req.headers.get("host") ?? "",
    );
    const cookie =
      new Bun.CookieMap(req.headers.get("cookie") ?? "").get(`${COOKIE}-${ctx.port}`) ?? "";
    const sessionOk = Boolean(cookie && secrets.session) && eq(cookie, secrets.session);
    const trusted = hostOk && sessionOk && req.headers.get("x-alphonse") === "1";
    const path = u.pathname;
    const q = u.searchParams;

    if (req.method === "GET") {
      if (path === "/") {
        if (!hostOk) {
          return jsonRes(HTTP.forbidden, "{}");
        }
        const given = q.get("c") ?? "";
        // The page moves itself to "/", not a 303: a redirect from a link opened by a script or a
        // DevTools-driven browser counts as cross-site, so Chrome would hold back the SameSite=Strict cookie.
        if (given && secrets.code && eq(given, secrets.code)) {
          return send(HTTP.ok, TO_ROOT, "text/html; charset=utf-8", {
            "Set-Cookie": `${COOKIE}-${ctx.port}=${secrets.session}; HttpOnly; SameSite=Strict; Path=/`,
          });
        }
        if (!sessionOk) {
          return jsonRes(HTTP.forbidden, "{}");
        }
        if (q.has("c")) {
          return send(HTTP.ok, TO_ROOT, "text/html; charset=utf-8");
        }
        let page = readFileSync(join(DASH_DIR, "index.html"), "utf8");
        const name = esc(basename(ROOT));
        page = page
          .replace("<title>Alphonse</title>", () => `<title>${name}</title>`)
          .replace("<b>Alphonse</b>", () => `<b>${name}</b>`);
        if (ctx.stale()) {
          page = page.replace('<span id="meta">connecting</span>', () => STALE_META);
        }
        return send(HTTP.ok, page, "text/html; charset=utf-8");
      }
      const icon = /^\/favicon-([a-z]+)\.svg$/.exec(path);
      if (icon) {
        return hostOk
          ? send(HTTP.ok, favicon(icon[1] ?? "", q.get("dot") === "1"), "image/svg+xml")
          : jsonRes(HTTP.forbidden, "{}");
      }
      if (path.startsWith("/static/")) {
        const name = path.slice(8);
        if (!(hostOk && sessionOk)) {
          return jsonRes(HTTP.forbidden, "{}");
        }
        if (name in STATIC_CSS) {
          return send(HTTP.ok, readFileSync(join(DASH_DIR, name)), STATIC_CSS[name]);
        }
        const script = join(DIST_DIR, name);
        return SCRIPT_NAME.test(name) && existsSync(script)
          ? send(HTTP.ok, readFileSync(script), "text/javascript")
          : jsonRes(HTTP.forbidden, "{}");
      }
      if (path.startsWith("/frame/")) {
        // No cookie in the sandboxed frame, so only the Host check guards these; none holds anything private.
        const name = path.slice(7);
        if (!hostOk) {
          return jsonRes(HTTP.forbidden, "{}");
        }
        if (name === "mermaid.js") {
          const lib = mermaidLibrary();
          return lib
            ? send(HTTP.ok, readFileSync(lib), "text/javascript", FRAME_HEADERS)
            : jsonRes(HTTP.notFound, "{}");
        }
        const f = FRAME_FILES[name];
        return f
          ? send(HTTP.ok, readFileSync(join(f[0], name)), f[1], FRAME_HEADERS)
          : jsonRes(HTTP.notFound, "{}");
      }
      if (!trusted) {
        return jsonRes(HTTP.forbidden, "{}");
      }
      if (path === "/api/sync") {
        return jsonRes(HTTP.ok, await syncStatus(ctx.stale()));
      }
      if (path === "/api/worktrees") {
        return jsonRes(HTTP.ok, await worktreeReport());
      }
      if (path === "/api/boards") {
        return jsonRes(
          HTTP.ok,
          JSON.stringify(Object.entries(BOARD_SPECS).map(([id, s]) => ({ id, label: s[0] }))),
        );
      }
      if (path === "/api/chat") {
        return jsonRes(HTTP.ok, JSON.stringify(chatTail()));
      }
      if (path === "/api/features") {
        return jsonRes(HTTP.ok, { mermaid: mermaidLibrary() !== null });
      }
      if (path === "/api/engines") {
        return jsonRes(HTTP.ok, modelChoices());
      }
      if (path === "/api/compact") {
        return jsonRes(HTTP.ok, compactSetting());
      }
      const m = /^\/api\/([a-z]+)\/(jobs|file|stages)$/.exec(path);
      const board = m?.[1] ?? "";
      const spec = BOARD_SPECS[board];
      if (!m || !spec) {
        return jsonRes(HTTP.notFound, "{}");
      }
      if (m[2] === "stages") {
        const comp = pipeline(ROOT);
        const custom = Object.keys(BASE_ORDER)
          .flatMap((wf) => Object.values(comp[wf]?.custom ?? {}))
          .filter((c) => c["workflow"] === board);
        return jsonRes(HTTP.ok, {
          order: comp[board]?.order ?? [],
          custom: Object.fromEntries(
            custom.map((c) => [
              txt(c["id"]),
              { label: c["label"] ?? null, blurb: c["brief"] || c["label"] || null },
            ]),
          ),
          proposal: proposalSummary(),
        });
      }
      if (m[2] === "jobs") {
        rebuildDashboard();
        return jsonRes(HTTP.ok, JSON.stringify(allJobs().filter(spec[1]).map(snapshot)), {
          "X-Dist": distStamp(),
          ...(ctx.stale() ? { "X-Board-Stale": "1" } : {}),
        });
      }
      const p = jobFile(board, q.get("job") ?? "", q.get("name") ?? "");
      if (!p) {
        return jsonRes(HTTP.notFound, "{}");
      }
      const data = readFileSync(p);
      return send(HTTP.ok, data, "text/plain; charset=utf-8", { "X-Base": sha(data) });
    }

    if (req.method !== "POST" || !trusted) {
      return jsonRes(HTTP.forbidden, "{}");
    }
    const n = Number(req.headers.get("content-length") || 0);
    if (!Number.isInteger(n) || n < 0) {
      return jsonRes(HTTP.badRequest, "{}");
    }
    if (n > MAX_BODY) {
      return jsonRes(HTTP.tooLarge, "{}");
    }
    let body: Obj;
    try {
      const v: unknown = JSON.parse((await req.text()) || "{}");
      if (!isObj(v)) {
        return jsonRes(HTTP.badRequest, "{}");
      }
      body = v;
    } catch {
      return jsonRes(HTTP.badRequest, "{}");
    }
    const jid = body["id"] ?? "";
    if (typeof jid !== "string") {
      return jsonRes(HTTP.badRequest, "{}");
    }
    if (path === "/api/worktrees/remove") {
      return jsonRes(HTTP.ok, await removeWorktree(str(body, "path")));
    }
    if (path === "/api/sync/run") {
      return jsonRes(HTTP.ok, await runSync(ctx.stale, ctx.startBoard, ctx.shutdown));
    }
    if (path === "/api/compact") {
      if (typeof body["on"] !== "boolean") {
        return jsonRes(HTTP.badRequest, "{}");
      }
      setAutoCompact(body["on"]);
      return jsonRes(HTTP.ok, compactSetting());
    }
    if (path === "/api/ask") {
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
        ts: new Date().toISOString().slice(0, 19),
        board: str(body, "board"),
        job: jid,
        question: str(body, "question"),
        mode: "act",
        answer: out["answer"] ?? "",
        error: out["error"] ?? "",
      });
      return jsonRes(HTTP.ok, out);
    }
    const sv = /^\/api\/([a-z]+)\/save$/.exec(path);
    if (sv && sv[1] && sv[1] in BOARD_SPECS) {
      return postSave(sv[1], jid, body);
    }
    const am = /^\/api\/([a-z]+)\/([a-z]+)$/.exec(path);
    const action = am && am[1] && am[1] in BOARD_SPECS ? ACTIONS[am[2] ?? ""] : undefined;
    if (!action) {
      return jsonRes(HTTP.notFound, "{}");
    }
    try {
      asHuman(() => action(jid, body));
    } catch (e) {
      if (e instanceof Refused) {
        console.error(`board request ${path} refused: ${e.message}`);
        return jsonRes(HTTP.conflict, { error: e.message });
      }
      console.error(`board request ${path} failed: ${String(e)}`);
      return jsonRes(HTTP.serverError, "{}");
    }
    return jsonRes(HTTP.ok, "{}");
  };
}
