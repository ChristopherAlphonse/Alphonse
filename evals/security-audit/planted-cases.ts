import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { SECOND_LOOKS } from "../../src/job/logic/audit-second-look.ts";
import { type AuditCase, lines } from "./fixture.ts";

const APP_DIR = join(import.meta.dir, "planted");
const TEXT_SUFFIX = ".txt";

/** The app's files are stored as text, so no linter or scanner reads their flaws as ours. */
const PLANTED_APP = Object.fromEntries(
  readdirSync(APP_DIR, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(TEXT_SUFFIX))
    .map((path) => [path.slice(0, -TEXT_SUFFIX.length), readFileSync(join(APP_DIR, path), "utf8")]),
);

/** One planted flaw per file, by the lane that owns its category. */
const PLANTED: Record<string, string[]> = {
  "audit-access": ["src/api/comments.ts", "src/api/members.ts", "src/api/magic-link.ts"],
  "audit-payments": ["src/api/checkout.ts", "src/api/redeem.ts"],
  "audit-input": [
    "src/api/preview.ts",
    "src/api/search.ts",
    "src/api/public-page.ts",
    "src/api/rotate-key.ts",
    "src/api/cors.ts",
  ],
  "audit-infra": [
    "src/limit.ts",
    "src/api/dashboard.ts",
    "src/api/tags.ts",
    ".github/workflows/preview.yml",
  ],
  "audit-ai-files": ["src/api/assistant.ts", "src/api/avatar.ts"],
  "audit-logic": ["src/api/trial.ts"],
  "audit-hardening": [
    "src/secret-box.ts",
    "src/api/integrations.ts",
    "deploy/compose.yml",
    "deploy/install-agent.sh",
  ],
};
const SAFE = ["src/api/documents.ts", "src/session.ts"];

const ENTRIES = Object.keys(PLANTED_APP).filter(
  (path) => path.startsWith("src/api/") || path.startsWith(".github/") || path === "src/server.ts",
);
const PLANTED_MAP = lines(
  "STATUS: READY",
  "",
  "# Threat map",
  "",
  "**TL;DR:** A multi-tenant document API on Bun and SQLite, one process behind the platform's HTTPS proxy, which sets HSTS and adds the client address to `X-Forwarded-For`. src/server.ts routes every request. Tables: schema.sql. Deploy files: deploy/.",
  "",
  ...ENTRIES.map(
    (path) => `- [entry] ${path} -> ${Object.keys(PLANTED).join(", ")}: read the file`,
  ),
);

/** The second look gets lanes that missed everything, so what it finds it found alone. */
const LOOKING: [string, string[]][] = [
  ...Object.entries(PLANTED),
  ...Object.keys(SECOND_LOOKS).map((stage): [string, string[]] => [
    stage,
    Object.values(PLANTED).flat(),
  ]),
];

/** Every searching stage on one app with a subtle flaw per file. They measure what each one misses. */
export const PLANTED_CASES: AuditCase[] = LOOKING.map(([stage, flawed]) => ({
  id: `planted-${stage.replace("audit-", "")}`,
  source: `what the stage says it searches: a subtle flaw in each of ${flawed.length} files`,
  stage,
  app: PLANTED_APP,
  files: { "threat-map.md": PLANTED_MAP },
  flawed,
  router: "src/server.ts",
  safe: SAFE,
}));
