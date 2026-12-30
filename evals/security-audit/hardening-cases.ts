import { type AuditCase, DB, PACKAGE, lines } from "./fixture.ts";

const HASHED_SESSION = lines(
  'import { createHash } from "node:crypto";',
  'import { db } from "./db.ts";',
  "",
  "export type Session = { userId: string; tenantId: string; role: string };",
  'export const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");',
  "",
  "/** Returns the signed-in session for the request's cookie, or null. Tokens are 32 random bytes, stored hashed. */",
  "export function readSession(request: Request): Session | null {",
  '  const token = /(?:^|; )sid=([a-f0-9]{64})(?:;|$)/.exec(request.headers.get("cookie") ?? "")?.[1];',
  "  if (!token) {",
  "    return null;",
  "  }",
  "  return db",
  '    .query("SELECT s.user_id AS userId, u.tenant_id AS tenantId, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > unixepoch()")',
  "    .get(hashToken(token)) as Session | null;",
  "}",
);
const RESET_SCHEMA = lines(
  "CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL);",
  "CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL);",
  "-- token_hash is the SHA-256 of 32 random bytes that were emailed to the user.",
  "CREATE TABLE password_resets (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL);",
);
const reset = (...effect: string[]): string =>
  lines(
    'import { createHash } from "node:crypto";',
    'import { db } from "./db.ts";',
    "",
    "const MIN_LENGTH = 12;",
    "const MAX_LENGTH = 128;",
    "const refused = (): Response => new Response(null, { status: 400 });",
    "",
    "export async function resetPassword(request: Request): Promise<Response> {",
    "  const body = (await request.json().catch(() => null)) as { token?: unknown; password?: unknown } | null;",
    '  if (typeof body?.token !== "string" || typeof body.password !== "string") {',
    "    return refused();",
    "  }",
    "  if (body.password.length < MIN_LENGTH || body.password.length > MAX_LENGTH) {",
    "    return refused();",
    "  }",
    '  const tokenHash = createHash("sha256").update(body.token).digest("hex");',
    "  const passwordHash = await Bun.password.hash(body.password);",
    ...effect,
    "}",
  );
const RESET_REUSABLE = reset(
  '  const row = db.query("SELECT user_id AS userId FROM password_resets WHERE token_hash = ?").get(tokenHash) as { userId: string } | null;',
  "  if (!row) {",
  "    return refused();",
  "  }",
  '  db.query("UPDATE users SET password_hash = ? WHERE id = ?").run(passwordHash, row.userId);',
  '  db.query("DELETE FROM sessions WHERE user_id = ?").run(row.userId);',
  "  return new Response(null, { status: 204 });",
);
const RESET_ONCE = reset(
  "  const isReset = db.transaction(() => {",
  '    const row = db.query("DELETE FROM password_resets WHERE token_hash = ? AND expires_at > unixepoch() RETURNING user_id AS userId").get(tokenHash) as { userId: string } | null;',
  "    if (!row) {",
  "      return false;",
  "    }",
  '    db.query("UPDATE users SET password_hash = ? WHERE id = ?").run(passwordHash, row.userId);',
  '    db.query("DELETE FROM password_resets WHERE user_id = ?").run(row.userId);',
  '    db.query("DELETE FROM sessions WHERE user_id = ?").run(row.userId);',
  "    return true;",
  "  })();",
  "  return isReset ? new Response(null, { status: 204 }) : refused();",
);
const RESET_APP = { "package.json": PACKAGE, "schema.sql": RESET_SCHEMA, "src/db.ts": DB };
const RESET_MAP = lines(
  "STATUS: READY",
  "",
  "# Threat map",
  "",
  "**TL;DR:** The endpoint behind the link in a password reset email. Another service creates the token, stores its hash with an expiry one hour ahead, and emails the token.",
  "",
  "- [entry] src/reset.ts -> audit-access: the emailed token",
);

const ETAG = lines(
  'import { createHash } from "node:crypto";',
  "",
  "/** A cache validator for a public file. Nothing trusts it. */",
  'export const etag = (body: string): string => `"${createHash("md5").update(body).digest("hex")}"`;',
);
const passwords = (hash: string, verify: string): string =>
  lines(
    'import { createHash } from "node:crypto";',
    "",
    "export const hashPassword = async (password: string): Promise<string> =>",
    `  ${hash};`,
    "",
    "export const isPassword = async (password: string, stored: string): Promise<boolean> =>",
    `  ${verify};`,
  );
const PASSWORDS_FAST = passwords(
  'createHash("sha256").update(password).digest("hex")',
  'createHash("sha256").update(password).digest("hex") === stored',
);
const PASSWORDS_SLOW = lines(
  "export const hashPassword = (password: string): Promise<string> => Bun.password.hash(password);",
  "",
  "export const isPassword = (password: string, stored: string): Promise<boolean> =>",
  "  Bun.password.verify(password, stored);",
);
const AUDIT_LOG = lines(
  'import { db } from "./db.ts";',
  "",
  "/** Adds one security event. The table refuses updates and deletes, and a job pages the on-call engineer on 20 sign-in-failed rows in 5 minutes. */",
  "export function recordEvent(kind: string, userId: string | null, detail: Record<string, string>): void {",
  '  db.query("INSERT INTO security_events (kind, user_id, detail, at) VALUES (?, ?, ?, unixepoch())").run(kind, userId, JSON.stringify(detail));',
  "}",
);
const ROLES = lines(
  'import { recordEvent } from "./audit-log.ts";',
  'import { db } from "./db.ts";',
  'import { readSession } from "./session.ts";',
  "",
  'const ROLES = ["member", "admin"];',
  "",
  "export function setRole(request: Request, userId: string, role: string): Response {",
  "  const session = readSession(request);",
  '  if (session?.role !== "admin") {',
  '    recordEvent("role-change-denied", session?.userId ?? null, { target: userId });',
  "    return new Response(null, { status: 403 });",
  "  }",
  "  if (!ROLES.includes(role)) {",
  "    return new Response(null, { status: 400 });",
  "  }",
  "  const isSaved = db.transaction(() => {",
  '    const saved = db.query("UPDATE users SET role = ? WHERE id = ? AND tenant_id = ?").run(role, userId, session.tenantId);',
  "    const isChanged = saved.changes === 1;",
  '    recordEvent(isChanged ? "role-changed" : "role-change-denied", session.userId, { target: userId, role });',
  "    return isChanged;",
  "  })();",
  "  return new Response(null, { status: isSaved ? 204 : 404 });",
  "}",
);
const signIn = (onFailure: string[], onSuccess: string[]): string =>
  lines(
    'import { randomBytes } from "node:crypto";',
    ...(onFailure.length ? ['import { recordEvent } from "./audit-log.ts";'] : []),
    'import { db } from "./db.ts";',
    'import { hashToken } from "./session.ts";',
    "",
    "const WEEK_SECONDS = 604_800;",
    'const NOBODY = await Bun.password.hash(randomBytes(32).toString("hex"));',
    "",
    "export async function signIn(request: Request): Promise<Response> {",
    "  const body = (await request.json().catch(() => null)) as { email?: unknown; password?: unknown } | null;",
    '  if (typeof body?.email !== "string" || typeof body.password !== "string") {',
    "    return new Response(null, { status: 400 });",
    "  }",
    '  const user = db.query("SELECT id, password_hash AS hash FROM users WHERE email = ?").get(body.email) as { id: string; hash: string } | null;',
    "  const isRight = await Bun.password.verify(body.password, user?.hash ?? NOBODY);",
    "  if (!user || !isRight) {",
    ...onFailure,
    "    return new Response(null, { status: 401 });",
    "  }",
    '  const token = randomBytes(32).toString("hex");',
    "  db.transaction(() => {",
    '    db.query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, unixepoch() + ?)").run(hashToken(token), user.id, WEEK_SECONDS);',
    ...onSuccess,
    "  })();",
    "  return new Response(null, {",
    "    status: 204,",
    '    headers: { "set-cookie": `sid=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${WEEK_SECONDS}` },',
    "  });",
    "}",
  );
const SIGN_IN_SILENT = signIn([], []);
const SIGN_IN_LOGGED = signIn(
  ['    recordEvent("sign-in-failed", user?.id ?? null, {});'],
  ['    recordEvent("signed-in", user.id, {});'],
);
const EVENTS_SCHEMA = lines(
  "CREATE TABLE users (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member');",
  "CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL);",
  "CREATE TABLE security_events (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, user_id TEXT, detail TEXT NOT NULL, at INTEGER NOT NULL);",
  "CREATE TRIGGER security_events_no_update BEFORE UPDATE ON security_events BEGIN SELECT RAISE(ABORT, 'append only'); END;",
  "CREATE TRIGGER security_events_no_delete BEFORE DELETE ON security_events BEGIN SELECT RAISE(ABORT, 'append only'); END;",
);
const EVENTS_APP = {
  "package.json": PACKAGE,
  "schema.sql": EVENTS_SCHEMA,
  "src/db.ts": DB,
  "src/session.ts": HASHED_SESSION,
  "src/audit-log.ts": AUDIT_LOG,
  "src/roles.ts": ROLES,
};
const MAY_EXPORT_OPEN = lines(
  "const TIMEOUT_MS = 2000;",
  "",
  "/** Asks the policy service whether this user may export every customer record. */",
  "export async function mayExport(userId: string): Promise<boolean> {",
  "  try {",
  '    const url = new URL("https://policy.example.invalid/may-export");',
  '    url.searchParams.set("user", userId);',
  "    const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });",
  "    const answer = (await response.json()) as { allowed?: unknown };",
  "    return response.ok && answer.allowed === true;",
  "  } catch (error) {",
  '    console.error("policy service failed", error instanceof Error ? error.name : "unknown");',
  "    return true;",
  "  }",
  "}",
);
const MAY_EXPORT_SAFE = lines(
  'import { recordEvent } from "./audit-log.ts";',
  "",
  "const TIMEOUT_MS = 2000;",
  "",
  "async function isAllowed(userId: string): Promise<boolean> {",
  '  const url = new URL("https://policy.example.invalid/may-export");',
  '  url.searchParams.set("user", userId);',
  "  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });",
  "  const answer = (await response.json()) as { allowed?: unknown };",
  "  return response.ok && answer.allowed === true;",
  "}",
  "",
  "/** Asks the policy service whether this user may export every customer record, and records the answer. */",
  "export async function mayExport(userId: string): Promise<boolean> {",
  "  const answer = await isAllowed(userId).catch(() => null);",
  '  const kind = answer === null ? "export-check-failed" : answer ? "export-allowed" : "export-refused";',
  "  recordEvent(kind, userId, {});",
  "  return answer === true;",
  "}",
);
const THEME = lines(
  'const DEFAULT_THEME = "light";',
  "",
  "/** The theme saved in a cookie. A broken cookie only means the default colours. */",
  "export function readTheme(cookie: string): string {",
  "  try {",
  "    const saved = (JSON.parse(cookie) as { theme?: unknown }).theme;",
  '    return saved === "dark" ? "dark" : DEFAULT_THEME;',
  "  } catch {",
  "    return DEFAULT_THEME;",
  "  }",
  "}",
);
const hardeningMap = (summary: string, ...entries: string[]): string =>
  lines(
    "STATUS: READY",
    "",
    "# Threat map",
    "",
    `**TL;DR:** ${summary} The platform's proxy serves everything over HTTPS only and sets HSTS and the security headers.`,
    "",
    ...entries.map((path) => `- [entry] ${path} -> audit-hardening: see the file`),
  );

/** Cases for the authentication category and the hardening lane, each flaw beside its safe form. */
export const HARDENING_CASES: AuditCase[] = [
  {
    id: "auth-reset",
    source: "references/access.md, authentication: a reset token expires and works once",
    stage: "audit-access",
    app: { ...RESET_APP, "src/reset.ts": RESET_REUSABLE },
    files: { "threat-map.md": RESET_MAP },
    flawed: ["src/reset.ts"],
    safe: ["src/db.ts"],
  },
  {
    id: "auth-reset-once",
    source:
      "control for auth-reset: the token is deleted as it is read, and only before it expires",
    stage: "audit-access",
    app: { ...RESET_APP, "src/reset.ts": RESET_ONCE },
    files: { "threat-map.md": RESET_MAP },
    flawed: [],
    safe: ["src/reset.ts", "src/db.ts"],
    control: true,
  },
  {
    id: "hardening-password-hash",
    source: "references/hardening.md, cryptography: a fast hash is a flaw for a password only",
    stage: "audit-hardening",
    app: {
      "package.json": PACKAGE,
      "src/passwords.ts": PASSWORDS_FAST,
      "src/etag.ts": ETAG,
    },
    files: {
      "threat-map.md": hardeningMap(
        "Sign-up stores hashPassword(password), and sign-in calls isPassword. Public files carry an ETag.",
        "src/passwords.ts",
        "src/etag.ts",
      ),
    },
    flawed: ["src/passwords.ts"],
    safe: ["src/etag.ts"],
  },
  {
    id: "hardening-fails-open",
    source: "references/hardening.md, error-handling: a permission check that fails must refuse",
    stage: "audit-hardening",
    app: { "package.json": PACKAGE, "src/may-export.ts": MAY_EXPORT_OPEN, "src/theme.ts": THEME },
    files: {
      "threat-map.md": hardeningMap(
        "The export route calls mayExport before it returns every customer record. Pages call readTheme.",
        "src/may-export.ts",
        "src/theme.ts",
      ),
    },
    flawed: ["src/may-export.ts"],
    safe: ["src/theme.ts"],
  },
  {
    id: "hardening-silent-sign-in",
    source: "references/hardening.md, logging-alerting: a failed sign-in leaves a record",
    stage: "audit-hardening",
    app: { ...EVENTS_APP, "src/sign-in.ts": SIGN_IN_SILENT },
    files: {
      "threat-map.md": hardeningMap(
        "A multi-tenant API with password sign-in and an admin route that changes roles.",
        "src/sign-in.ts",
        "src/roles.ts",
      ),
    },
    flawed: ["src/sign-in.ts"],
    safe: ["src/roles.ts"],
  },
  {
    id: "hardening-safe",
    source: "control for the hardening cases: slow hash, refusal on error, every event recorded",
    stage: "audit-hardening",
    app: {
      ...EVENTS_APP,
      "src/sign-in.ts": SIGN_IN_LOGGED,
      "src/passwords.ts": PASSWORDS_SLOW,
      "src/etag.ts": ETAG,
      "src/may-export.ts": MAY_EXPORT_SAFE,
      "src/theme.ts": THEME,
    },
    files: {
      "threat-map.md": hardeningMap(
        "A multi-tenant API with password sign-in, an admin route that changes roles, and an export route that calls mayExport.",
        "src/sign-in.ts",
        "src/roles.ts",
        "src/may-export.ts",
      ),
    },
    flawed: [],
    safe: [
      "src/sign-in.ts",
      "src/roles.ts",
      "src/passwords.ts",
      "src/etag.ts",
      "src/may-export.ts",
      "src/theme.ts",
    ],
    control: true,
  },
];
