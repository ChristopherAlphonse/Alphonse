import type { BoardDefinition, Job, Stage } from "@/store/types.ts";

const BUILD_COLUMNS = 4;
const REVIEW_COLUMNS = 3;
const PROVE_COLUMNS = 2;
const SECURITY_COLUMNS = 5;
const SHORT_SHA_LENGTH = 7;

const BUILD_STAGES: Stage[] = [
  { id: "shape", label: "Shape", blurb: "Decide what to build, or reject it." },
  { id: "spec", label: "Spec", blurb: "Write the plan. You approve it here." },
  {
    id: "build",
    label: "Feature",
    blurb: "Write the code, then the checks run.",
  },
  {
    id: "build-review",
    label: "Review",
    blurb: "One reviewer reads the gated diff.",
  },
  { id: "polish", label: "Polish", blurb: "Strip comments and workarounds." },
  {
    id: "ship",
    label: "Ship",
    blurb: "PR body and commit message, then a commit on the branch.",
  },
  { id: "ready", label: "Ready", blurb: "Commit on the branch." },
];

function tasksLabel(progress: Job["progress"]): string {
  const [completedCount, totalCount] = progress ?? [];
  return totalCount ? `${completedCount}/${totalCount}` : "-";
}

const PROVE_STAGES: Stage[] = [
  { id: "prove", label: "Prove", blurb: "Run it for real and write the UAT." },
  { id: "ready", label: "Ready", blurb: "UAT written. Nothing was edited." },
];

const REVIEW_STAGES: Stage[] = [
  {
    id: "scope",
    label: "Scope",
    blurb: "Find the diff and the repo's own checks.",
  },
  {
    id: "review",
    label: "Review",
    blurb: "Reviewers read the diff in parallel.",
  },
  {
    id: "reconcile",
    label: "Reconcile",
    blurb: "Merge the reviews into one ranked list.",
  },
  {
    id: "verify",
    label: "Verify",
    blurb: "Rerun the evidence, drop what fails.",
  },
  {
    id: "report",
    label: "Report",
    blurb: "Write the report and paste-ready comments.",
  },
  { id: "ready", label: "Ready", blurb: "Report written. Nothing was posted." },
];

const SECURITY_STAGES: Stage[] = [
  { id: "threat-map", label: "Threat map", blurb: "Map who can reach what, and how." },
  { id: "audit-access", label: "Access", blurb: "Ownership, roles and private data." },
  { id: "audit-payments", label: "Payments", blurb: "Money, webhooks and race conditions." },
  { id: "audit-input", label: "Input", blurb: "Injection, XSS, CSRF and CORS." },
  {
    id: "audit-infra",
    label: "Infrastructure",
    blurb: "Limits, dependencies, caches and exhaustion.",
  },
  { id: "audit-ai-files", label: "AI and files", blurb: "Prompt injection and uploads." },
  { id: "disprove", label: "Disprove", blurb: "A second agent tries to break every finding." },
  { id: "remediate", label: "Fix plan", blurb: "Order the fixes, each with its test." },
  { id: "audit-report", label: "Report", blurb: "Findings, coverage and what was not seen." },
  { id: "ready", label: "Ready", blurb: "Report written. Nothing was edited." },
];

function findingBits(job: Job): { text: string; cls?: string }[][] {
  const { FINDINGS: findings, BLOCKERS: blockers } = job.report;
  if (findings === undefined) {
    return [];
  }
  const blocking =
    blockers === undefined
      ? []
      : [{ text: `${blockers} blockers`, cls: Number(blockers) ? "FAIL" : "PASS" }];
  return [[{ text: `${findings} findings` }, ...blocking]];
}

function reviewVerdictChips(job: Job): { text: string; cls?: string }[] {
  return Object.entries(job.reviews).map(([reviewerName, verdict]) => ({
    text: verdict ? `${reviewerName} ${verdict}` : `${reviewerName} ...`,
    cls: verdict ?? "",
  }));
}

function humanActionPath(job: Job): string {
  if (job.canApprove) {
    return "approve";
  }
  if (job.canCommit) {
    return "commit";
  }
  if (job.canRetry) {
    return "retry";
  }
  return "unblock";
}

export const BOARD_DEFINITIONS: Record<string, Omit<BoardDefinition, "id" | "label">> = {
  build: {
    blurb: "Take a feature from idea to a local commit.",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 9l9-5 9 5-9 5-9-5z"/><path d="M3 14l9 5 9-5"/></svg>',
    stages: BUILD_STAGES,
    lane: "Feature jobs",
    columns: BUILD_COLUMNS,
    homeStage: "build",
    doneLabel: "Ready to land",
    intro: "Plain commits and pushes are allowed. Board buttons stay yours.",
    kind: "Build job",
    stats: (job) => [
      [job.round ? `${job.round}/${job.roundLimit ?? "?"}` : "-", "round"],
      [tasksLabel(job.progress), "tasks"],
    ],
    place: (job) => job.branch ?? job.worktree,
    humanActionPath,
    statusBits: (job) => [
      [
        ...(job.stage === "gate" || job.gate
          ? [{ text: `gate ${job.gate || "pending"}`, cls: job.gate || "" }]
          : []),
        ...(job.stage === "repair" ? [{ text: "repairing", cls: "FAIL" }] : []),
        ...(job.commit || job.tip
          ? [
              {
                text: `commit ${(job.commit || job.tip || "").slice(0, SHORT_SHA_LENGTH)}`,
                cls: "PASS",
              },
            ]
          : []),
      ],
    ],
  },
  review: {
    blurb: "Review a branch. Read-only, never edits code.",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/></svg>',
    stages: REVIEW_STAGES,
    lane: "Code review jobs",
    columns: REVIEW_COLUMNS,
    homeStage: "scope",
    doneLabel: "Reported",
    intro: "Read-only. Nothing is edited, committed, pushed or posted.",
    kind: "Code review",
    stats: (job) => [
      [job.report.FINDINGS ?? "-", "findings"],
      [job.report.BLOCKERS ?? "-", "blockers"],
    ],
    place: (job) => {
      if (!job.review) {
        return job.branch ?? job.worktree;
      }
      return job.review.head ? `${job.review.baseRef} .. ${job.review.headRef}` : "investigation";
    },
    humanActionPath,
    statusBits: (job) => [
      ...findingBits(job),
      ...(Object.values(job.reviews).some(Boolean) || job.stage === "review"
        ? [reviewVerdictChips(job)]
        : []),
    ],
  },
  prove: {
    blurb: "Check a finished task works for real. Never edits code.",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    stages: PROVE_STAGES,
    lane: "Acceptance jobs",
    columns: PROVE_COLUMNS,
    homeStage: "prove",
    doneLabel: "Proved",
    intro: "Runs the real thing and writes a UAT. Nothing is edited, committed, pushed or posted.",
    kind: "Acceptance",
    stats: (job) => [[job.report.STATUS ?? "-", "result"]],
    place: () => null,
    humanActionPath,
    statusBits: (job) =>
      job.report.STATUS ? [[{ text: `UAT ${job.report.STATUS}`, cls: job.report.STATUS }]] : [],
  },
  security: {
    blurb: "Audit a whole project for exploitable flaws. Never edits code.",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 3v6c0 4.5-3.4 7.8-8 9-4.6-1.2-8-4.5-8-9V6z"/></svg>',
    stages: SECURITY_STAGES,
    lane: "Security audits",
    columns: SECURITY_COLUMNS,
    homeStage: "threat-map",
    doneLabel: "Audited",
    intro:
      "Reads one fixed commit. Nothing is edited, committed, pushed or posted. Start each fix as its own Feature job.",
    kind: "Security audit",
    stats: (job) => [
      [job.report.FINDINGS ?? "-", "confirmed"],
      [job.report.BLOCKERS ?? "-", "critical or high"],
      [job.report.POTENTIAL ?? "-", "to check"],
    ],
    place: (job) =>
      job.review ? `commit ${job.review.head.slice(0, SHORT_SHA_LENGTH)}` : job.worktree,
    humanActionPath,
    statusBits: (job) => [
      ...findingBits(job),
      ...(job.report.ASSESSMENT ? [[{ text: job.report.ASSESSMENT.toLowerCase() }]] : []),
    ],
  },
};
