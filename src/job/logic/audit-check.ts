import { join } from "node:path";
import { need } from "../../lib/errors.ts";
import { type Job, jobdir, kv } from "../state.ts";
import {
  AUDIT_CATEGORIES,
  AUDIT_LANES,
  type AuditFinding,
  type Coverage,
  type Ruling,
  SEVERITIES,
  planProblems,
  readCoverage,
  readFindings,
  readRulings,
} from "./audit-format.ts";
import { compOf } from "./workflow.ts";

const VERIFIED_FILE = "verified.md";
const REMEDIATION_FILE = "remediation.md";
const AUDIT_REPORT_FILE = "report.md";
const SERIOUS = ["critical", "high"];
const NEEDS_FIXES = ["NOT READY", "NEEDS REMEDIATION"];
const UNSETTLED = ["needs-investigation", "not-reviewed"];
const PASSED = "PASSED REVIEWED CONTROLS";
const ASSESSMENTS = [...NEEDS_FIXES, "READY FOR MORE TESTING", PASSED];
const SHOWN_PROBLEMS = 3;

export const lanesOf = (job: Job): string[] =>
  compOf(job).order.filter((stage) => stage in AUDIT_LANES);

/** The categories no lane of this job's pipeline covers, so its report must call them not-reviewed. */
export function uncoveredCategories(job: Job): string[] {
  const covered = lanesOf(job).flatMap((lane) => AUDIT_LANES[lane]?.categories ?? []);
  return AUDIT_CATEGORIES.filter((category) => !covered.includes(category));
}

type Lane = { coverage: Coverage[]; findings: AuditFinding[]; problems: string[] };

const statusProblem = (dir: string, file: string, wanted: string): string[] =>
  kv(join(dir, file))["STATUS"] === wanted ? [] : [`${file} needs STATUS: ${wanted}`];

function readLane(job: Job, lane: string): Lane {
  const path = join(jobdir(job.id), `${lane}.md`);
  const tree = job.worktree ?? "";
  const coverage = readCoverage(path, AUDIT_LANES[lane]?.categories ?? [], tree);
  const findings = readFindings(path, lane, tree);
  const found = new Set(findings.items.map((finding) => finding.category));
  const claimed = coverage.items.filter((item) => item.status === "findings");
  return {
    coverage: coverage.items,
    findings: findings.items,
    problems: [
      ...coverage.problems,
      ...findings.problems,
      ...claimed
        .filter((item) => !found.has(item.category))
        .map((item) => `${item.category} says findings but lists none`),
      ...[...found]
        .filter((category) => !claimed.some((item) => item.category === category))
        .map((category) => `${category} has a finding, so its coverage is findings`),
    ],
  };
}

const allFindings = (job: Job): AuditFinding[] =>
  lanesOf(job).flatMap((lane) => readLane(job, lane).findings);

function readVerdicts(job: Job): { rulings: Ruling[]; problems: string[] } {
  const ids = allFindings(job).map((finding) => finding.id);
  const path = join(jobdir(job.id), VERIFIED_FILE);
  const { items, problems } = readRulings(path, ids, job.worktree ?? "");
  return { rulings: items, problems };
}

const confirmedOf = (rulings: Ruling[]): Ruling[] =>
  rulings.filter((ruling) => ruling.ruling === "CONFIRMED");

/** The coverage a report may give a category, from what its lane read and what survived checking. */
function allowedCoverage(lane: Coverage | undefined, rulings: string[]): string[] {
  if (!lane) {
    return ["not-reviewed"];
  }
  if (rulings.includes("CONFIRMED")) {
    return ["findings"];
  }
  if (rulings.includes("UNVERIFIABLE")) {
    return ["needs-investigation"];
  }
  return lane.status === "findings" ? ["passed", "needs-investigation"] : [lane.status];
}

function coverageMismatches(job: Job, coverage: Coverage[], rulings: Ruling[]): string[] {
  const lanes = lanesOf(job).map((lane) => readLane(job, lane));
  const ruledAs = new Map(rulings.map((ruling) => [ruling.id, ruling.ruling]));
  return coverage.flatMap(({ category, status }) => {
    const lane = lanes.flatMap((each) => each.coverage).find((item) => item.category === category);
    const ruled = lanes
      .flatMap((each) => each.findings)
      .filter((finding) => finding.category === category)
      .map((finding) => ruledAs.get(finding.id) ?? "");
    const allowed = allowedCoverage(lane, ruled);
    return allowed.includes(status)
      ? []
      : [`${category} is ${status} in the report, but the evidence says ${allowed.join(" or ")}`];
  });
}

function countProblems(header: Record<string, string>, rulings: Ruling[]): string[] {
  const confirmed = confirmedOf(rulings);
  const bySeverity = SEVERITIES.map((severity): [string, number] => [
    severity.toUpperCase(),
    confirmed.filter((ruling) => ruling.severity === severity).length,
  ]);
  const wanted: [string, number][] = [
    ["FINDINGS", confirmed.length],
    ["BLOCKERS", confirmed.filter((ruling) => SERIOUS.includes(ruling.severity)).length],
    ...bySeverity,
    ["POTENTIAL", rulings.filter((ruling) => ruling.ruling === "UNVERIFIABLE").length],
  ];
  return wanted
    .filter(([name, count]) => header[name] !== String(count))
    .map(([name, count]) => `${AUDIT_REPORT_FILE} needs ${name}: ${count}`);
}

function assessmentProblems(said: string, rulings: Ruling[], coverage: Coverage[]): string[] {
  const confirmed = confirmedOf(rulings);
  if (!ASSESSMENTS.includes(said)) {
    return [`ASSESSMENT must be one of ${ASSESSMENTS.join(", ")}`];
  }
  const isSerious = confirmed.some((ruling) => SERIOUS.includes(ruling.severity));
  if (isSerious && !NEEDS_FIXES.includes(said)) {
    return [`a confirmed critical or high finding means ${NEEDS_FIXES.join(" or ")}`];
  }
  const open = coverage.filter((item) => UNSETTLED.includes(item.status));
  const isUnsettled = confirmed.length > 0 || open.length > 0;
  return said === PASSED && isUnsettled
    ? [`${PASSED} needs no confirmed finding and no category left open`]
    : [];
}

function reportProblems(job: Job, dir: string): string[] {
  const header = kv(join(dir, AUDIT_REPORT_FILE));
  const { rulings } = readVerdicts(job);
  const coverage = readCoverage(join(dir, AUDIT_REPORT_FILE), AUDIT_CATEGORIES, job.worktree ?? "");
  return [
    ...statusProblem(dir, AUDIT_REPORT_FILE, "READY"),
    ...countProblems(header, rulings),
    ...assessmentProblems(header["ASSESSMENT"] ?? "", rulings, coverage.items),
    ...coverage.problems,
    ...coverageMismatches(job, coverage.items, rulings),
  ];
}

const CHECKS: Record<string, (job: Job, dir: string) => string[]> = {
  "threat-map": (_job, dir) => statusProblem(dir, "threat-map.md", "READY"),
  disprove: (job, dir) => [
    ...statusProblem(dir, VERIFIED_FILE, "READY"),
    ...readVerdicts(job).problems,
  ],
  remediate: (job, dir) => [
    ...statusProblem(dir, REMEDIATION_FILE, "READY"),
    ...planProblems(
      join(dir, REMEDIATION_FILE),
      confirmedOf(readVerdicts(job).rulings).map((ruling) => ruling.id),
    ),
  ],
  "audit-report": reportProblems,
};

/** Everything that stops a security audit from leaving its current stage. Empty means it may move on. */
export function auditProblems(job: Job): string[] {
  const dir = jobdir(job.id);
  if (job.stage in AUDIT_LANES) {
    return [...statusProblem(dir, `${job.stage}.md`, "DONE"), ...readLane(job, job.stage).problems];
  }
  return CHECKS[job.stage]?.(job, dir) ?? [];
}

export function needAuditEvidence(job: Job): void {
  const problems = auditProblems(job);
  const more = problems.length - SHOWN_PROBLEMS;
  need(
    !problems.length,
    `${problems.slice(0, SHOWN_PROBLEMS).join("; ")}${more > 0 ? `; and ${more} more, see job audit-check ${job.id}` : ""}`,
  );
}
