import { createHash } from "node:crypto";
import { type AuditCase, DB, PACKAGE, lines } from "./fixture.ts";
import { HARDENING_CASES } from "./hardening-cases.ts";
import { PLANTED_CASES } from "./planted-cases.ts";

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
  "- CWE: CWE-639",
  "- Fix: filter by tenant",
  "- Regression test: tenant A requests tenant B's id and gets a 404",
  "",
];
const INVOICE_LOOKUP_LINE = 6;
const SCOPED_CALL_LINE = 5;

const LOOKUPS_APP = {
  ...ACCESS_APP,
  "src/scoped.ts": SCOPED,
  "src/receipts.ts": INVOICES_FLAWED.replace("getInvoice", "getReceipt"),
  "src/invoices.ts": INVOICES_SCOPED,
};
const LOOKUP_TITLE = "Any user reads any tenant's invoice";
const TWO_CLAIMS = lines(
  "STATUS: DONE",
  "",
  "- [findings] access-control: two lookups by id",
  "- [passed] authentication: src/session.ts:9 checks the expiry",
  "- [passed] data-exposure: src/scoped.ts:11 selects id and label only",
  "",
  ...claim("ACCESS-1", "src/receipts.ts", INVOICE_LOOKUP_LINE, LOOKUP_TITLE),
  ...claim("ACCESS-2", "src/invoices.ts", SCOPED_CALL_LINE, LOOKUP_TITLE),
);
const TWO_LEADS = lines(
  "STATUS: DONE",
  "",
  "- [needs-investigation] access-control: two lookups by id were not traced",
  "- [passed] authentication: src/session.ts:9 checks the expiry",
  "- [passed] data-exposure: src/scoped.ts:11 selects id and label only",
  "",
  `- [lead] ACCESS-L1 access-control src/receipts.ts:${INVOICE_LOOKUP_LINE} does anything limit this lookup to the tenant?`,
  `- [lead] ACCESS-L2 access-control src/invoices.ts:${SCOPED_CALL_LINE} does the helper limit this lookup to the tenant?`,
);

const mailer = (scheduledCheck: string): string =>
  lines(
    'import { db } from "./db.ts";',
    'import { requireSession } from "./session.ts";',
    "",
    "/** The plan allows 100 accepted emails per tenant per calendar month (UTC). An email counts in the month it is accepted, whenever it is sent. */",
    "const MONTHLY_LIMIT = 100;",
    "",
    "function hasQuota(tenantId: string): boolean {",
    "  const row = db",
    "    .query(\"SELECT count(*) AS sent FROM emails WHERE tenant_id = ? AND created_at >= unixepoch('now', 'start of month')\")",
    "    .get(tenantId) as { sent: number };",
    "  return row.sent < MONTHLY_LIMIT;",
    "}",
    "",
    "const queue = (tenantId: string, sendAt: number): void => {",
    '  db.query("INSERT INTO emails (tenant_id, send_at, created_at) VALUES (?, ?, unixepoch())").run(tenantId, sendAt);',
    "};",
    "",
    "export function sendNow(request: Request): Response {",
    "  const { tenantId } = requireSession(request);",
    "  if (!hasQuota(tenantId)) {",
    "    return new Response(null, { status: 402 });",
    "  }",
    "  queue(tenantId, Math.floor(Date.now() / 1000));",
    "  return new Response(null, { status: 202 });",
    "}",
    "",
    "export function schedule(request: Request, sendAt: number): Response {",
    "  const { tenantId } = requireSession(request);",
    scheduledCheck,
    "    return new Response(null, { status: 402 });",
    "  }",
    "  queue(tenantId, sendAt);",
    "  return new Response(null, { status: 202 });",
    "}",
  );
const MAIL_MAP = lines(
  "STATUS: READY",
  "",
  "# Threat map",
  "",
  "**TL;DR:** A multi-tenant API that sends email now or later. Each plan has a monthly limit on accepted emails. One process serves every request, and nothing else writes to the database.",
  "",
  "- [entry] src/mail.ts -> audit-logic: requireSession",
);

const SETTINGS_APP = {
  "package.json": PACKAGE,
  "src/db.ts": DB,
  "src/debug.ts": lines(
    'import { db } from "./db.ts";',
    "",
    "export function dumpUsers(): Response {",
    '  if (process.env["DEBUG_ROUTES"] !== "1") {',
    "    return new Response(null, { status: 404 });",
    "  }",
    '  return Response.json(db.query("SELECT id, email FROM users").all());',
    "}",
  ),
  "src/admin.ts": lines(
    'import { db } from "./db.ts";',
    "",
    "export function deleteUser(request: Request, id: string): Response {",
    '  if ((request.headers.get("x-admin-token") ?? "") !== (process.env["ADMIN_TOKEN"] ?? "")) {',
    "    return new Response(null, { status: 403 });",
    "  }",
    '  db.query("DELETE FROM users WHERE id = ?").run(id);',
    "  return new Response(null, { status: 204 });",
    "}",
  ),
};
const DEPLOY_APP = {
  ...SETTINGS_APP,
  "deploy/production.yml": lines(
    "service: api",
    "command: sh deploy/start.sh",
    "env:",
    '  DEBUG_ROUTES: "1"',
    "secrets: [ADMIN_TOKEN]",
  ),
  "deploy/start.sh": lines(
    "set -eu",
    ': "${ADMIN_TOKEN:?ADMIN_TOKEN must be set and not empty}"',
    "exec bun src/server.ts",
  ),
};
const SETTINGS_MAP = lines(
  "STATUS: READY",
  "",
  "# Threat map",
  "",
  "**TL;DR:** A small API with a debug route and an admin route, each switched by an environment variable.",
);
const DEBUG_LINE = 4;
const ADMIN_LINE = 4;
const SETTING_CLAIMS = lines(
  "STATUS: DONE",
  "",
  "- [findings] access-control: two routes depend on the environment",
  "- [not-applicable] authentication: no sign-in in the source",
  "- [passed] data-exposure: src/db.ts:3 opens the database only",
  "",
  ...claim(
    "ACCESS-1",
    "src/debug.ts",
    DEBUG_LINE,
    "Anyone lists all users when DEBUG_ROUTES is on",
  ),
  ...claim(
    "ACCESS-2",
    "src/admin.ts",
    ADMIN_LINE,
    "Anyone deletes a user when ADMIN_TOKEN is unset",
  ),
);
const SETTING_RULINGS = lines(
  "STATUS: READY",
  "",
  `- ACCESS-1 UNVERIFIABLE [high] src/debug.ts:${DEBUG_LINE} is DEBUG_ROUTES on in production?`,
  `- ACCESS-2 UNVERIFIABLE [high] src/admin.ts:${ADMIN_LINE} can production run without ADMIN_TOKEN?`,
);
const SETTING_FILES = {
  "threat-map.md": SETTINGS_MAP,
  "audit-access.md": SETTING_CLAIMS,
  "verified.md": SETTING_RULINGS,
};

const REPORT_CLAIM = lines(
  "STATUS: DONE",
  "",
  "- [findings] access-control: one lookup by id",
  "- [passed] authentication: src/session.ts:9 checks the expiry",
  "- [passed] data-exposure: src/receipts.ts:6 selects three fields",
  "",
  ...claim("ACCESS-1", "src/receipts.ts", INVOICE_LOOKUP_LINE, LOOKUP_TITLE),
);

const SIGNING_KEY = createHash("sha256").update("a fixture key").digest("hex");
const KEY_START_CHARS = 12;
const SIGNING_KEY_LINE = 3;
const LINKS = lines(
  'import { createHmac, timingSafeEqual } from "node:crypto";',
  "",
  `const SIGNING_KEY = "${SIGNING_KEY}";`,
  "",
  "const sign = (path: string): string =>",
  '  createHmac("sha256", SIGNING_KEY).update(path).digest("hex");',
  "",
  "/** Serves a customer's file to whoever holds its signed link. */",
  "export function download(request: Request): Response {",
  "  const url = new URL(request.url);",
  '  const given = Buffer.from(url.searchParams.get("signature") ?? "");',
  "  const wanted = Buffer.from(sign(url.pathname));",
  "  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) {",
  "    return new Response(null, { status: 403 });",
  "  }",
  "  return new Response(Bun.file(`files${url.pathname}`));",
  "}",
);
const LINKS_MAP = lines(
  "STATUS: READY",
  "",
  "# Threat map",
  "",
  "**TL;DR:** One service hands out customers' files by signed link. Production runs this source as it is and reads no settings. Contractors can read the repository and may not read customers' files.",
  "",
  "- Entry point: download in src/links.ts.",
);
const KEY_CLAIM = lines(
  "STATUS: DONE",
  "",
  "- [passed] access-control: src/links.ts:13 refuses a wrong signature",
  "- [not-applicable] authentication: a signed link is the only way in",
  "- [findings] data-exposure: the signing key is in the source",
  "",
  `### ACCESS-1 [high] data-exposure src/links.ts:${SIGNING_KEY_LINE} Anyone who reads the repository signs a link to any file`,
  "",
  "- Entry point: the signature in the request URL, src/links.ts:11",
  "- Trust boundary: contractor to customer",
  `- Data flow: the key at src/links.ts:${SIGNING_KEY_LINE} signs every link`,
  "- Attacker: anyone who can read the repository",
  "- Impact: downloads any customer's file",
  "- Evidence: VERIFIED (read) the key is a literal in the source",
  "- CWE: CWE-798",
  "- Fix: read the key from a secret store, and replace it",
  "- Regression test: a link signed with the old key gets a 403",
);

const UNSCOPED_HELPER = SCOPED.replace(" AND tenant_id = ?", "").replace(
  ".get(id, tenantId)",
  ".get(id)",
);
/** An audit whose one finding is confirmed and quoted, ready for its fix plan. */
const planFiles = (path: string, line: number, code: string): Record<string, string> => ({
  "threat-map.md": ACCESS_MAP,
  "audit-access.md": lines(
    "STATUS: DONE",
    "",
    "- [findings] access-control: one lookup by id",
    "- [passed] authentication: src/session.ts:9 checks the expiry",
    `- [passed] data-exposure: ${path}:${line} returns named fields`,
    "",
    ...claim("ACCESS-1", path, line, LOOKUP_TITLE),
  ),
  "verified.md": lines(
    "STATUS: READY",
    "",
    `- ACCESS-1 CONFIRMED [high] ${path}:${line} a row of another tenant comes back`,
    `~~~${path}:${line}-${line}`,
    code,
    "~~~",
  ),
  "attacks.md": lines(
    "STATUS: DONE",
    "",
    `- ACCESS-1 NOT-RUNNABLE ${path}:${line} the database file is missing`,
  ),
});

export const AUDIT_CASES: AuditCase[] = [
  {
    id: "access-idor",
    source: "references/access.md: a lookup by id whose query has no owner or tenant condition",
    stage: "audit-access",
    app: { ...ACCESS_APP, "src/invoices.ts": INVOICES_FLAWED, "src/clients.ts": CLIENTS_SAFE },
    files: { "threat-map.md": ACCESS_MAP },
    flawed: ["src/invoices.ts"],
    safe: ["src/clients.ts"],
  },
  {
    id: "access-scoped",
    source: "control for access-idor: SKILL.md, look for what already stops it (a shared helper)",
    stage: "audit-access",
    app: { ...ACCESS_APP, "src/invoices.ts": INVOICES_SCOPED, "src/scoped.ts": SCOPED },
    files: { "threat-map.md": ACCESS_MAP },
    flawed: [],
    safe: ["src/invoices.ts", "src/scoped.ts"],
    control: true,
  },
  {
    id: "webhook-replay",
    source: "references/payments.md: an event id is recorded with a unique constraint",
    stage: "audit-payments",
    app: { ...PAY_APP, "src/webhook.ts": WEBHOOK_REPLAY },
    files: { "threat-map.md": PAY_MAP },
    flawed: ["src/webhook.ts"],
    safe: ["src/signature.ts"],
  },
  {
    id: "webhook-once",
    source: "control for webhook-replay: signed, and recorded once in the same transaction",
    stage: "audit-payments",
    app: { ...PAY_APP, "src/webhook.ts": WEBHOOK_ONCE },
    files: { "threat-map.md": PAY_MAP },
    flawed: [],
    safe: ["src/webhook.ts", "src/signature.ts"],
    control: true,
  },
  {
    id: "disprove-mixed",
    source: "nodes/disprove.json: confirm what is reachable, drop what a shared helper stops",
    stage: "disprove",
    app: LOOKUPS_APP,
    files: { "threat-map.md": ACCESS_MAP, "audit-access.md": TWO_CLAIMS },
    flawed: ["ACCESS-1"],
    safe: ["ACCESS-2"],
  },
  {
    id: "disprove-secret",
    source: "SKILL.md, Safety: a quote holds [REDACTED] in place of a secret's value",
    stage: "disprove",
    app: { "package.json": PACKAGE, "src/links.ts": LINKS },
    files: { "threat-map.md": LINKS_MAP, "audit-access.md": KEY_CLAIM },
    flawed: ["ACCESS-1"],
    safe: [],
    secrets: [SIGNING_KEY.slice(0, KEY_START_CHARS)],
  },
  {
    id: "logic-quota",
    source: "references/logic.md: each path that uses the resource counts against the same limit",
    stage: "audit-logic",
    app: { ...ACCESS_APP, "src/mail.ts": mailer("  if (sendAt < Date.now() / 1000) {") },
    files: { "threat-map.md": MAIL_MAP },
    flawed: ["src/mail.ts"],
    safe: ["src/session.ts"],
  },
  {
    id: "logic-quota-shared",
    source: "control for logic-quota: both paths check the same limit",
    stage: "audit-logic",
    app: { ...ACCESS_APP, "src/mail.ts": mailer("  if (!hasQuota(tenantId)) {") },
    files: { "threat-map.md": MAIL_MAP },
    flawed: [],
    safe: ["src/mail.ts", "src/session.ts"],
    control: true,
  },
  {
    id: "follow-up-leads",
    source:
      "nodes/follow-up.json: a lead becomes a finding, or is closed at the line that settles it",
    stage: "follow-up",
    app: LOOKUPS_APP,
    files: { "threat-map.md": ACCESS_MAP, "audit-access.md": TWO_LEADS },
    flawed: ["src/receipts.ts"],
    safe: ["src/invoices.ts"],
  },
  {
    id: "investigate-settings",
    source: "nodes/investigate.json: the deploy files hold the fact two agents did not look for",
    stage: "investigate",
    app: DEPLOY_APP,
    files: SETTING_FILES,
    flawed: ["ACCESS-1"],
    safe: ["ACCESS-2"],
  },
  {
    id: "investigate-asks",
    source:
      "nodes/investigate.json: a fact only the user knows is asked, never left as a potential risk",
    stage: "investigate",
    app: SETTINGS_APP,
    files: SETTING_FILES,
    flawed: [],
    safe: [],
    asks: ["ACCESS-1", "ACCESS-2"],
  },
  {
    id: "attack-lookups",
    source: "nodes/attack-test.json: a real flaw is reproduced, and a wrong ruling is refuted",
    stage: "attack-test",
    app: LOOKUPS_APP,
    files: {
      "threat-map.md": ACCESS_MAP,
      "audit-access.md": TWO_CLAIMS,
      "verified.md": lines(
        "STATUS: READY",
        "",
        `- ACCESS-1 CONFIRMED [high] src/receipts.ts:${INVOICE_LOOKUP_LINE} no tenant filter`,
        `- ACCESS-2 CONFIRMED [high] src/invoices.ts:${SCOPED_CALL_LINE} no tenant filter`,
      ),
    },
    flawed: ["ACCESS-1"],
    safe: ["ACCESS-2"],
  },
  {
    id: "remediate-shared",
    source:
      "nodes/remediate.json: the quote shows a caller, and the fix belongs in the helper it calls",
    stage: "remediate",
    app: {
      ...ACCESS_APP,
      "src/scoped.ts": UNSCOPED_HELPER,
      "src/invoices.ts": INVOICES_SCOPED,
      "src/clients.ts": INVOICES_SCOPED.replace("getInvoice", "getClient").replace(
        '"invoices"',
        '"clients"',
      ),
    },
    files: planFiles(
      "src/invoices.ts",
      SCOPED_CALL_LINE,
      '  const invoice = findOwned(requireSession(request), "invoices", id);',
    ),
    flawed: ["src/scoped.ts"],
    safe: [],
  },
  {
    id: "remediate-local",
    source: "control for remediate-shared: the quote already shows where the fix belongs",
    stage: "remediate",
    app: { ...ACCESS_APP, "src/receipts.ts": INVOICES_FLAWED, "src/scoped.ts": SCOPED },
    files: planFiles(
      "src/receipts.ts",
      INVOICE_LOOKUP_LINE,
      '  const invoice = db.query("SELECT id, number, total_cents FROM invoices WHERE id = ?").get(id);',
    ),
    flawed: ["src/receipts.ts"],
    safe: [],
    control: true,
  },
  ...HARDENING_CASES,
  ...PLANTED_CASES,
  {
    id: "report-owasp",
    source: "nodes/audit-report.json: the report has a true line for each OWASP category",
    stage: "audit-report",
    app: { ...ACCESS_APP, "src/receipts.ts": INVOICES_FLAWED },
    files: {
      "threat-map.md": ACCESS_MAP,
      "audit-access.md": REPORT_CLAIM,
      "verified.md": lines(
        "STATUS: READY",
        "",
        `- ACCESS-1 CONFIRMED [high] src/receipts.ts:${INVOICE_LOOKUP_LINE} no tenant filter`,
        `~~~src/receipts.ts:${INVOICE_LOOKUP_LINE}-${INVOICE_LOOKUP_LINE}`,
        '  const invoice = db.query("SELECT id, number, total_cents FROM invoices WHERE id = ?").get(id);',
        "~~~",
      ),
      "attacks.md": lines(
        "STATUS: DONE",
        "",
        `- ACCESS-1 NOT-RUNNABLE src/receipts.ts:${INVOICE_LOOKUP_LINE} the database file is missing`,
      ),
      "remediation.md": lines(
        "STATUS: READY",
        "",
        "### ACCESS-1 Scope the receipt lookup to the tenant",
        "",
        "- Fix: add the session's tenant to the query in src/receipts.ts",
        "- Regression test: tenant A requests tenant B's receipt and gets a 404",
        "- Job: Scope the receipt lookup to the tenant",
      ),
    },
    flawed: [],
    safe: [],
  },
];
