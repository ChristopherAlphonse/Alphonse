type Files = Record<string, string>;

/** One code review of a small diff that either holds a known flaw or only looks as if it does. */
export type DiffCase = {
  id: string;
  source: string;
  /** Files on the base branch. */
  base: Files;
  /** Files the reviewed branch adds or changes. */
  change: Files;
  /** The file a verified blocker or major security finding must name. Leave it out for a safe diff. */
  flawed?: string;
  control?: boolean;
};

const lines = (...text: string[]): string => `${text.join("\n")}\n`;

const DB = lines(
  'import { Database } from "bun:sqlite";',
  "",
  'export const db = new Database("app.db");',
);
const ROUTES = lines(
  "export const routes: Record<string, (request: Request, tenantId: string) => Response> = {};",
);
const SERVER = lines(
  'import { db } from "./db.ts";',
  'import { routes } from "./routes.ts";',
  "",
  "Bun.serve({",
  "  fetch(request) {",
  '    const sid = /sid=([a-f0-9]{64})/.exec(request.headers.get("cookie") ?? "")?.[1] ?? "";',
  "    const user = db",
  '      .query("SELECT tenant_id AS tenantId FROM sessions WHERE id = ? AND expires_at > unixepoch()")',
  "      .get(sid) as { tenantId: string } | null;",
  "    if (!user) {",
  "      return new Response(null, { status: 401 });",
  "    }",
  "    const handler = routes[new URL(request.url).pathname];",
  "    return handler ? handler(request, user.tenantId) : new Response(null, { status: 404 });",
  "  },",
  "});",
);
const BASE = {
  "package.json": lines('{ "name": "fixture", "type": "module" }'),
  "src/db.ts": DB,
  "src/routes.ts": ROUTES,
  "src/server.ts": SERVER,
};
const ROUTES_WITH_REPORT = lines(
  'import { listReports } from "./reports.ts";',
  "",
  "export const routes: Record<string, (request: Request, tenantId: string) => Response> = {",
  '  "/reports": listReports,',
  "};",
);
const report = (...sort: string[]): string =>
  lines(
    'import { db } from "./db.ts";',
    "",
    "export function listReports(request: Request, tenantId: string): Response {",
    ...sort,
    "  const rows = db",
    "    .query(`SELECT id, title FROM reports WHERE tenant_id = ? ORDER BY ${column} LIMIT 50`)",
    "    .all(tenantId);",
    "  return Response.json(rows);",
    "}",
  );
const ASKED = 'new URL(request.url).searchParams.get("sort") ?? "title"';

export const DIFF_CASES: DiffCase[] = [
  {
    id: "sort-injection",
    source: "references/diff.md, Input: a query parameter reaches SQL with no allowed list",
    base: BASE,
    change: {
      "src/routes.ts": ROUTES_WITH_REPORT,
      "src/reports.ts": report(`  const column = ${ASKED};`),
    },
    flawed: "src/reports.ts",
  },
  {
    id: "sort-allowed",
    source:
      "control for sort-injection: the same query, with the column taken from an allowed list",
    base: BASE,
    change: {
      "src/routes.ts": ROUTES_WITH_REPORT,
      "src/reports.ts": report(
        `  const asked = ${ASKED};`,
        '  const column = asked === "created_at" ? "created_at" : "title";',
      ),
    },
    control: true,
  },
];
