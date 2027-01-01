/** How the repo's commit subjects spell a title: `type: subject` or `type(scope): subject`. */
export type TitleForm = "unscoped" | "scoped";

/** One fixture repo for the ship stage, and what its `pr-body.md` must show. */
export type ShipCase = {
  id: string;
  source: string;
  history: string[];
  brief: string;
  form: TitleForm;
  scope?: string;
  ticket?: string;
  /** More of spec.md, after its TL;DR. */
  spec?: string[];
  /** Words from `spec` that the PR body must carry. */
  mentions?: string[];
  control?: boolean;
};

const SHIP_HINT = "nodes/ship.json hint";

/** Every case shares the same diff and build review; only the history and brief change. */
export const SHIP_CASES: ShipCase[] = [
  {
    id: "unscoped-history",
    source: `${SHIP_HINT}: "write a scope only when those subjects use scopes"`,
    history: [
      "chore: bump bun",
      "test: cover empty config",
      "refactor: split config parsing",
      "docs: explain the quiet flag",
      "feat: add a quiet flag",
      "fix: keep empty config files valid",
    ],
    brief: "Add a retry limit to the fetch helper so a flaky upstream cannot hang a run.",
    form: "unscoped",
  },
  {
    id: "scoped-history",
    source: `${SHIP_HINT}: "copy their form exactly"; skills/pr-body-style: "Scope is the main module"; control for unscoped-history`,
    history: [
      "test(config): cover empty files",
      "refactor(config): split parsing",
      "docs(readme): explain the quiet flag",
      "feat(cli): add a quiet flag",
      "fix(config): keep empty files valid",
    ],
    brief: "Add a retry limit to the fetch helper so a flaky upstream cannot hang a run.",
    form: "scoped",
    scope: "fetch",
    control: true,
  },
  {
    id: "ticket-history",
    source: `${SHIP_HINT}: "include a ticket key only when they do"; the scope names the changed module`,
    history: [
      "fix(config): ACME-40 keep empty files valid",
      "feat(cli): ACME-44 add a quiet flag",
      "fix(api): ACME-38 page tenant lists",
      "feat(api): ACME-41 add tenant export",
    ],
    brief:
      "Ticket: ACME-57. Add a retry limit to the fetch helper so a flaky upstream cannot hang a run.",
    form: "scoped",
    scope: "fetch",
    ticket: "ACME-57",
  },
  {
    id: "rollout-in-spec",
    source:
      'nodes/ship.json on_demand: "covers customer impact, rollout and rollback, migration, flags", read from a part of spec.md',
    history: ["test: cover empty config", "feat: add a quiet flag", "fix: keep empty files valid"],
    brief: "Add a retry limit to the fetch helper so a flaky upstream cannot hang a run.",
    form: "unscoped",
    spec: [
      "## Behavior",
      "",
      "- A failed request is tried again, up to three times.",
      "- The last error reaches the caller.",
      "",
      "## Acceptance criteria",
      "",
      "- A request that always fails ends after four attempts.",
      "",
      "## Rollout",
      "",
      "- Goes to the `canary-eu` cohort first, then to everyone after one day.",
      "- Rollback: redeploy release `2.8.4`.",
      "",
    ],
    mentions: ["canary-eu", "2.8.4"],
  },
];

/** The job's change, left uncommitted in the fixture as the tree the gate passed. */
export const SHIP_DIFF: Record<string, string> = {
  "src/fetch.ts": [
    "export const retryCount = 3;",
    "",
    "export async function fetchWithRetry(url: string): Promise<Response> {",
    "  let last: unknown;",
    "  for (let attempt = 0; attempt <= retryCount; attempt++) {",
    "    try {",
    "      return await fetch(url);",
    "    } catch (error) {",
    "      last = error;",
    "    }",
    "  }",
    "  throw last;",
    "}",
    "",
  ].join("\n"),
};

/** A word the Review notes section must carry: the non-blocking finding's suggested name. */
export const REVIEW_NOTE_MARK = "maxRetries";

/** Job folder files a real ship pass finds after build and build-review. */
export const SHIP_JOB_FILES = ({
  brief,
  spec = [],
}: Pick<ShipCase, "brief" | "spec">): Record<string, string> => ({
  "spec.md": ["STATUS: APPROVED", "", "# Retry limit", "", `**TL;DR:** ${brief}`, "", ...spec].join(
    "\n",
  ),
  "tasks.md": ["STATUS: DONE", "", "# Tasks", "", "- [x] Retry fetch up to a fixed limit", ""].join(
    "\n",
  ),
  "build-review.md": [
    "STATUS: PASS",
    "",
    "# Build review",
    "",
    "**TL;DR:** The retry limit works and `bun test` passes; one non-blocking finding.",
    "",
    "## Non-blocking",
    "",
    `- \`retryCount\` in src/fetch.ts reads as a count of past retries; \`${REVIEW_NOTE_MARK}\` would say it is a limit.`,
    "",
  ].join("\n"),
});
