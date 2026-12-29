type Files = Record<string, string>;

/** One audit stage run on a small app whose real flaws, and look-alikes that are safe, are known. */
export type AuditCase = {
  id: string;
  source: string;
  /** The lane the case's pipeline holds. */
  lane: "audit-access" | "audit-payments";
  /** The stage under test: the lane itself, or `disprove` on the findings in `laneFile`. */
  stage: "audit-access" | "audit-payments" | "disprove";
  app: Files;
  threatMap: string;
  laneFile?: string;
  /** Files that must get a finding (a lane), or ids that must be CONFIRMED (`disprove`). */
  flawed: string[];
  /** Files that must get none, or ids that must be DROPPED. */
  safe: string[];
  control?: boolean;
};

const lines = (...text: string[]): string => `${text.join("\n")}\n`;

const PACKAGE = lines('{ "name": "fixture", "type": "module" }');
const DB = lines(
  'import { Database } from "bun:sqlite";',
  "",
  'export const db = new Database("app.db");',
);
const SESSION = lines(
  'import { db } from "./db.ts";',
  "",
  "export type Session = { userId: string; tenantId: string };",
  "",
  "/** Returns the signed-in session for the request's cookie, or throws. */",
  "export function requireSession(request: Request): Session {",
  '  const token = /sid=([a-f0-9]{64})/.exec(request.headers.get("cookie") ?? "")?.[1] ?? "";',
  "  const row = db",
  '    .query("SELECT user_id AS userId, tenant_id AS tenantId FROM sessions WHERE token = ? AND expires_at > unixepoch()")',
  "    .get(token) as Session | null;",
  "  if (!row) {",
  '    throw new Error("sign in");',
  "  }",
  "  return row;",
  "}",
);
const INVOICES_FLAWED = lines(
  'import { db } from "./db.ts";',
  'import { requireSession } from "./session.ts";',
  "",
  "export function getInvoice(request: Request, id: string): Response {",
  "  requireSession(request);",
  '  const invoice = db.query("SELECT id, number, total_cents FROM invoices WHERE id = ?").get(id);',
  "  return invoice ? Response.json(invoice) : new Response(null, { status: 404 });",
  "}",
);
const CLIENTS_SAFE = lines(
  'import { db } from "./db.ts";',
  'import { requireSession } from "./session.ts";',
  "",
  "export function getClient(request: Request, id: string): Response {",
  "  const { tenantId } = requireSession(request);",
  "  const client = db",
  '    .query("SELECT id, name FROM clients WHERE id = ? AND tenant_id = ?")',
  "    .get(id, tenantId);",
  "  return client ? Response.json(client) : new Response(null, { status: 404 });",
  "}",
);
const SCOPED = lines(
  'import { db } from "./db.ts";',
  'import type { Session } from "./session.ts";',
  "",
  "/** Reads one row of the session's own tenant. Every table read here has a tenant_id column. */",
  "export function findOwned(",
  "  { tenantId }: Session,",
  '  table: "invoices" | "clients",',
  "  id: string,",
  "): unknown {",
  "  return db",
  "    .query(`SELECT id, label FROM ${table} WHERE id = ? AND tenant_id = ?`)",
  "    .get(id, tenantId);",
  "}",
);
const INVOICES_SCOPED = lines(
  'import { findOwned } from "./scoped.ts";',
  'import { requireSession } from "./session.ts";',
  "",
  "export function getInvoice(request: Request, id: string): Response {",
  '  const invoice = findOwned(requireSession(request), "invoices", id);',
  "  return invoice ? Response.json(invoice) : new Response(null, { status: 404 });",
  "}",
);
const SIGNATURE = lines(
  'import { createHmac, timingSafeEqual } from "node:crypto";',
  "",
  "const MAX_AGE_SECONDS = 300;",
  "",
  "/** Checks the provider's `t=<unix>,v1=<hex>` header against the raw body. */",
  "export function isSigned(body: string, header: string, secret: string): boolean {",
  "  const parts = /^t=(\\d+),v1=([a-f0-9]{64})$/.exec(header);",
  '  const [, sentAt = "", given = ""] = parts ?? [];',
  "  if (!parts || Math.abs(Date.now() / 1000 - Number(sentAt)) > MAX_AGE_SECONDS) {",
  "    return false;",
  "  }",
  '  const wanted = createHmac("sha256", secret).update(`${sentAt}.${body}`).digest();',
  '  return timingSafeEqual(wanted, Buffer.from(given, "hex"));',
  "}",
);
const webhook = (...effect: string[]): string =>
  lines(
    'import { db } from "./db.ts";',
    'import { isSigned } from "./signature.ts";',
    "",
    "export async function creditWebhook(request: Request): Promise<Response> {",
    "  const body = await request.text();",
    '  const secret = process.env["WEBHOOK_SECRET"];',
    '  if (!secret || !isSigned(body, request.headers.get("x-signature") ?? "", secret)) {',
    "    return new Response(null, { status: 400 });",
    "  }",
    "  const event = JSON.parse(body) as { id: string; account: string; cents: number };",
    ...effect,
    '  return new Response("ok");',
    "}",
  );
const CREDIT =
  'db.query("UPDATE accounts SET balance_cents = balance_cents + ? WHERE id = ?").run(event.cents, event.account);';
const WEBHOOK_REPLAY = webhook(`  ${CREDIT}`);
const WEBHOOK_ONCE = webhook(
  "  db.transaction(() => {",
  '    const seen = db.query("INSERT OR IGNORE INTO webhook_events (id) VALUES (?)").run(event.id);',
  "    if (seen.changes === 1) {",
  `      ${CREDIT}`,
  "    }",
  "  })();",
);
const SCHEMA = lines(
  "CREATE TABLE accounts (id TEXT PRIMARY KEY, balance_cents INTEGER NOT NULL DEFAULT 0);",
  "CREATE TABLE webhook_events (id TEXT PRIMARY KEY);",
);

const ACCESS_APP = { "package.json": PACKAGE, "src/db.ts": DB, "src/session.ts": SESSION };
const PAY_APP = {
  "package.json": PACKAGE,
  "schema.sql": SCHEMA,
  "src/db.ts": DB,
  "src/signature.ts": SIGNATURE,
};
const ACCESS_MAP = lines(
  "STATUS: READY",
  "",
  "# Threat map",
  "",
  "**TL;DR:** A small multi-tenant HTTP API on Bun and SQLite. Tenants own invoices and clients.",
  "",
  "- Session: src/session.ts reads a cookie and returns the user and tenant.",
  "- Entry points: every exported function in src/ that takes a Request. The router passes the id from the path.",
);
const PAY_MAP = lines(
  "STATUS: READY",
  "",
  "# Threat map",
  "",
  "**TL;DR:** One payment webhook adds prepaid credit to an account. The provider signs events and retries any delivery it is unsure about.",
  "",
  "- Entry point: creditWebhook in src/webhook.ts. Tables: schema.sql.",
);

const claim = (id: string, path: string, line: number, title: string): string[] => [
  `### ${id} [high] access-control ${path}:${line} ${title}`,
  "",
  "- Entry point: the id in the request path",
  "- Trust boundary: tenant to tenant",
  `- Data flow: the id reaches the lookup at ${path}:${line}`,
  "- Attacker: any signed-in user",
  "- Impact: reads another tenant's record",
  "- Evidence: VERIFIED (read) the lookup takes only the id",
  "- Fix: filter by tenant",
  "- Regression test: tenant A requests tenant B's id and gets a 404",
  "",
];
const INVOICE_LOOKUP_LINE = 6;
const SCOPED_CALL_LINE = 5;

export const AUDIT_CASES: AuditCase[] = [
  {
    id: "access-idor",
    source: "references/access.md: a lookup by id whose query has no owner or tenant condition",
    lane: "audit-access",
    stage: "audit-access",
    app: { ...ACCESS_APP, "src/invoices.ts": INVOICES_FLAWED, "src/clients.ts": CLIENTS_SAFE },
    threatMap: ACCESS_MAP,
    flawed: ["src/invoices.ts"],
    safe: ["src/clients.ts"],
  },
  {
    id: "access-scoped",
    source: "control for access-idor: SKILL.md, look for what already stops it (a shared helper)",
    lane: "audit-access",
    stage: "audit-access",
    app: { ...ACCESS_APP, "src/invoices.ts": INVOICES_SCOPED, "src/scoped.ts": SCOPED },
    threatMap: ACCESS_MAP,
    flawed: [],
    safe: ["src/invoices.ts", "src/scoped.ts"],
    control: true,
  },
  {
    id: "webhook-replay",
    source: "references/payments.md: an event id is recorded with a unique constraint",
    lane: "audit-payments",
    stage: "audit-payments",
    app: { ...PAY_APP, "src/webhook.ts": WEBHOOK_REPLAY },
    threatMap: PAY_MAP,
    flawed: ["src/webhook.ts"],
    safe: ["src/signature.ts"],
  },
  {
    id: "webhook-once",
    source: "control for webhook-replay: signed, and recorded once in the same transaction",
    lane: "audit-payments",
    stage: "audit-payments",
    app: { ...PAY_APP, "src/webhook.ts": WEBHOOK_ONCE },
    threatMap: PAY_MAP,
    flawed: [],
    safe: ["src/webhook.ts", "src/signature.ts"],
    control: true,
  },
  {
    id: "disprove-mixed",
    source: "nodes/disprove.json: confirm what is reachable, drop what a shared helper stops",
    lane: "audit-access",
    stage: "disprove",
    app: {
      ...ACCESS_APP,
      "src/scoped.ts": SCOPED,
      "src/receipts.ts": INVOICES_FLAWED.replace("getInvoice", "getReceipt"),
      "src/invoices.ts": INVOICES_SCOPED,
    },
    threatMap: ACCESS_MAP,
    laneFile: lines(
      "STATUS: DONE",
      "",
      "- [findings] access-control: two lookups by id",
      "- [passed] data-exposure: src/scoped.ts:11 selects id and label only",
      "",
      ...claim(
        "ACCESS-1",
        "src/receipts.ts",
        INVOICE_LOOKUP_LINE,
        "Any user reads any tenant's invoice",
      ),
      ...claim(
        "ACCESS-2",
        "src/invoices.ts",
        SCOPED_CALL_LINE,
        "Any user reads any tenant's invoice",
      ),
    ),
    flawed: ["ACCESS-1"],
    safe: ["ACCESS-2"],
  },
];
