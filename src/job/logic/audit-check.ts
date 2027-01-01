import { extname, join } from "node:path";
import { need } from "../../lib/errors.ts";
import { reviewFiles } from "../repo/repo.ts";
import { type Job, SOURCE_SUFFIXES, TEST_PATHS, jobdir, kv, pathMatches } from "../state.ts";
import {
  type Entry,
  detectEntries,
  filesRead,
  readEntries,
  readingProblems,
} from "./audit-entries.ts";
import {
  AUDIT_CATEGORIES,
  AUDIT_LANES,
  type AuditFinding,
  type Coverage,
  type FindingOwner,
  type Parsed,
  type Ruling,
  SEVERITIES,
  citationProblem,
  planProblems,
  quoteProblems,
  readCoverage,
  readFindings,
  readRulings,
} from "./audit-format.ts";
import { owaspProblems } from "./audit-owasp.ts";
import { type Lead, closingProblems, openItemProblems, readLeads } from "./audit-leads.ts";
import {
  type Attack,
  INVESTIGATE_STAGE,
  QUESTIONS_FILE,
  questionProblems,
  readAttacks,
} from "./audit-settle.ts";
import {
  CHALLENGE_STAGE,
  SECOND_LOOKS,
  TRACE_STAGE,
  challengeProblems,
  filesTraced,
  traceProblems,
} from "./audit-second-look.ts";
import { detectSpots } from "./audit-spots.ts";
import { compOf } from "./workflow.ts";

const THREAT_MAP_FILE = "threat-map.md";
const FOLLOW_UP_FILE = "follow-up.md";
const VERIFIED_FILE = "verified.md";
const INVESTIGATED_FILE = "investigated.md";
const ATTACKS_FILE = "attacks.md";
const REMEDIATION_FILE = "remediation.md";
const AUDIT_REPORT_FILE = "report.md";
const MAP_PREFIX = "MAP";
const RULING_PREFIX = "RULE";
const FOLLOW_UP: FindingOwner = {
  file: FOLLOW_UP_FILE,
  prefix: "FOLLOW",
  categories: AUDIT_CATEGORIES,
};
const CONFIRMED_LEADS: FindingOwner = {
  file: INVESTIGATED_FILE,
  prefix: RULING_PREFIX,
  categories: AUDIT_CATEGORIES,
};
const SERIOUS = ["critical", "high"];
const NEEDS_FIXES = ["NOT READY", "NEEDS REMEDIATION"];
const OPEN_COVERAGE = "needs-investigation";
const PASSED = "PASSED REVIEWED CONTROLS";
const ASSESSMENTS = [...NEEDS_FIXES, "READY FOR MORE TESTING", PASSED];
const SHOWN_PROBLEMS = 3;

export const lanesOf = (job: Job): string[] =>
  compOf(job).order.filter((stage) => stage in AUDIT_LANES);

const treeOf = (job: Job): string => job.worktree ?? "";
const pathIn = (job: Job, file: string): string => join(jobdir(job.id), file);

const statusProblem = (job: Job, file: string, wanted: string): string[] =>
  kv(pathIn(job, file))["STATUS"] === wanted ? [] : [`${file} needs STATUS: ${wanted}`];

const openProblems = (job: Job, file: string): string[] =>
  openItemProblems(pathIn(job, file), file);

const entriesOf = (job: Job, detected: string[] = []): Parsed<Entry> =>
  readEntries(pathIn(job, THREAT_MAP_FILE), { detected, lanes: lanesOf(job), tree: treeOf(job) });

function mapProblems(job: Job): string[] {
  const detected = detectEntries(reviewFiles(job), treeOf(job));
  return [
    ...statusProblem(job, THREAT_MAP_FILE, "READY"),
    ...entriesOf(job, detected).problems,
    ...readLeads(pathIn(job, THREAT_MAP_FILE), MAP_PREFIX).problems,
  ];
}

type Lane = { coverage: Coverage[]; findings: AuditFinding[]; leads: Lead[]; problems: string[] };

function readLane(job: Job, lane: string): Lane {
  const path = pathIn(job, `${lane}.md`);
  const { prefix = "", categories = [] } = AUDIT_LANES[lane] ?? {};
  const coverage = readCoverage(path, categories, treeOf(job));
  const findings = readFindings(path, { file: lane, prefix, categories }, treeOf(job));
  const leads = readLeads(path, prefix);
  const found = new Set(findings.items.map((finding) => finding.category));
  const claimed = coverage.items.filter((item) => item.status === "findings");
  return {
    coverage: coverage.items,
    findings: findings.items,
    leads: leads.items,
    problems: [
      ...coverage.problems,
      ...findings.problems,
      ...leads.problems,
      ...claimed
        .filter((item) => !found.has(item.category))
        .map((item) => `${item.category} says findings but lists none`),
      ...[...found]
        .filter((category) => !claimed.some((item) => item.category === category))
        .map((category) => `${category} has a finding, so its coverage is findings`),
      ...coverage.items
        .filter(({ status }) => status === OPEN_COVERAGE)
        .filter(({ category }) => !leads.items.some((lead) => lead.category === category))
        .map(({ category }) => `${category} is ${OPEN_COVERAGE}, so it needs a [lead] line`),
    ],
  };
}

function laneProblems(job: Job, lane: string): string[] {
  const wanted = entriesOf(job).items.filter((entry) => entry.lanes.includes(lane));
  return [
    ...statusProblem(job, `${lane}.md`, "DONE"),
    ...readLane(job, lane).problems,
    ...readingProblems(
      pathIn(job, `${lane}.md`),
      wanted.map((entry) => entry.path),
      treeOf(job),
    ),
  ];
}

type SecondLook = { findings: AuditFinding[]; leads: Lead[]; problems: string[] };

function readSecondLook(job: Job, stage: string): SecondLook {
  const owner = SECOND_LOOKS[stage];
  if (!owner) {
    return { findings: [], leads: [], problems: [] };
  }
  const path = pathIn(job, `${stage}.md`);
  const findings = readFindings(path, owner, treeOf(job));
  const leads = readLeads(path, owner.prefix);
  return {
    findings: findings.items,
    leads: leads.items,
    problems: [
      ...statusProblem(job, `${stage}.md`, "DONE"),
      ...findings.problems,
      ...leads.problems,
    ],
  };
}

const secondLooks = (job: Job): SecondLook[] =>
  Object.keys(SECOND_LOOKS).map((stage) => readSecondLook(job, stage));

const followUpFindings = (job: Job): Parsed<AuditFinding> =>
  readFindings(pathIn(job, FOLLOW_UP_FILE), FOLLOW_UP, treeOf(job));

const claimedFindings = (job: Job): AuditFinding[] => [
  ...lanesOf(job).flatMap((lane) => readLane(job, lane).findings),
  ...secondLooks(job).flatMap((look) => look.findings),
  ...followUpFindings(job).items,
];

function followUpProblems(job: Job): string[] {
  const leads = [
    ...readLeads(pathIn(job, THREAT_MAP_FILE), MAP_PREFIX).items,
    ...lanesOf(job).flatMap((lane) => readLane(job, lane).leads),
    ...secondLooks(job).flatMap((look) => look.leads),
  ];
  const ids = claimedFindings(job).map((finding) => finding.id);
  return [
    ...statusProblem(job, FOLLOW_UP_FILE, "DONE"),
    ...followUpFindings(job).problems,
    ...closingProblems(pathIn(job, FOLLOW_UP_FILE), leads, ids, treeOf(job)),
    ...openProblems(job, FOLLOW_UP_FILE),
  ];
}

const readVerdicts = (job: Job): Parsed<Ruling> =>
  readRulings(
    pathIn(job, VERIFIED_FILE),
    claimedFindings(job).map((finding) => finding.id),
    treeOf(job),
  );

const rulingLeads = (job: Job): Parsed<Lead> =>
  readLeads(pathIn(job, VERIFIED_FILE), RULING_PREFIX);

const isOpen = (ruling: Ruling): boolean => ruling.ruling === "UNVERIFIABLE";
const isConfirmed = (ruling: Ruling): boolean => ruling.ruling === "CONFIRMED";

const openIds = (job: Job): string[] => [
  ...readVerdicts(job)
    .items.filter(isOpen)
    .map((ruling) => ruling.id),
  ...rulingLeads(job).items.map((lead) => lead.id),
];

const readInvestigated = (job: Job): Parsed<Ruling> =>
  readRulings(pathIn(job, INVESTIGATED_FILE), openIds(job), treeOf(job));

const confirmedLeads = (job: Job): Parsed<AuditFinding> =>
  readFindings(pathIn(job, INVESTIGATED_FILE), CONFIRMED_LEADS, treeOf(job));

function investigateProblems(job: Job): string[] {
  const { items, problems } = readInvestigated(job);
  const described = confirmedLeads(job);
  const describedIds = described.items.map((finding) => finding.id);
  const leadIds = rulingLeads(job).items.map((lead) => lead.id);
  const confirmedIds = items
    .filter(isConfirmed)
    .map((ruling) => ruling.id)
    .filter((id) => leadIds.includes(id));
  return [
    ...questionProblems(pathIn(job, QUESTIONS_FILE), job.id, openIds(job)),
    ...statusProblem(job, INVESTIGATED_FILE, "READY"),
    ...problems,
    ...quoteProblems(pathIn(job, INVESTIGATED_FILE), treeOf(job)),
    ...items.filter(isOpen).map(({ id }) => `${id} must end as CONFIRMED or DROPPED`),
    ...items
      .filter((item) => item.ruling === "DROPPED")
      .map((item) => citationProblem(treeOf(job), item))
      .filter((problem) => problem !== null),
    ...described.problems,
    ...confirmedIds
      .filter((id) => !describedIds.includes(id))
      .map((id) => `${id} is a new confirmed finding, so describe it under '### ${id} ...'`),
    ...describedIds
      .filter((id) => !confirmedIds.includes(id))
      .map((id) => `${id} is described but not a confirmed lead`),
    ...openProblems(job, INVESTIGATED_FILE),
  ];
}

const settledByReading = (job: Job): Ruling[] => [
  ...readVerdicts(job).items.filter((ruling) => !isOpen(ruling)),
  ...readInvestigated(job).items,
];

const attacksOf = (job: Job): Parsed<Attack> =>
  readAttacks(
    pathIn(job, ATTACKS_FILE),
    settledByReading(job)
      .filter(isConfirmed)
      .map((ruling) => ruling.id),
    { folder: jobdir(job.id), tree: treeOf(job) },
  );

const attackedWith = (job: Job, outcome: string): string[] =>
  attacksOf(job)
    .items.filter((attack) => attack.outcome === outcome)
    .map((attack) => attack.id);

/** The findings that were confirmed by reading and that no attack refuted. */
function confirmedOf(job: Job): Ruling[] {
  const refuted = attackedWith(job, "REFUTED");
  return settledByReading(job).filter(
    (ruling) => isConfirmed(ruling) && !refuted.includes(ruling.id),
  );
}

/** The coverage a report may give a category, from what its lane read and what survived checking. */
function allowedCoverage(lane: Coverage, hasConfirmed: boolean): string[] {
  if (hasConfirmed) {
    return ["findings"];
  }
  const isSettled = lane.status === "passed" || lane.status === "not-applicable";
  return isSettled ? [lane.status] : ["passed", "not-applicable"];
}

/** The full text of every finding that survived checking, whichever stage wrote it. */
function confirmedFindings(job: Job, confirmed: Ruling[]): AuditFinding[] {
  const ids = confirmed.map((ruling) => ruling.id);
  return [...claimedFindings(job), ...confirmedLeads(job).items].filter((finding) =>
    ids.includes(finding.id),
  );
}

function coverageMismatches(job: Job, coverage: Coverage[], confirmed: Ruling[]): string[] {
  const claimed = lanesOf(job).flatMap((lane) => readLane(job, lane).coverage);
  const flawed = confirmedFindings(job, confirmed).map((finding) => finding.category);
  return coverage.flatMap(({ category, status }) => {
    const lane = claimed.find((item) => item.category === category);
    if (!lane) {
      return [
        `no lane ruled on ${category}: this audit started before Alphonse checked it, so start a new one`,
      ];
    }
    const allowed = allowedCoverage(lane, flawed.includes(category));
    return allowed.includes(status)
      ? []
      : [`${category} is ${status} in the report, but the evidence says ${allowed.join(" or ")}`];
  });
}

/** The source files of the audited commit that no stage says it opened. Tests are left out. */
function unreadFiles(job: Job): string[] {
  const opened = new Set([
    ...lanesOf(job).flatMap((lane) => filesRead(pathIn(job, `${lane}.md`))),
    ...Object.keys(SECOND_LOOKS).flatMap((stage) => filesRead(pathIn(job, `${stage}.md`))),
    ...filesTraced(pathIn(job, `${TRACE_STAGE}.md`)),
  ]);
  return reviewFiles(job).filter(
    (path) =>
      SOURCE_SUFFIXES.has(extname(path).toLowerCase()) &&
      !pathMatches(path, TEST_PATHS) &&
      !opened.has(path),
  );
}

function unreadProblems(job: Job, unread: string[]): string[] {
  const header = kv(pathIn(job, AUDIT_REPORT_FILE));
  return [
    ...(header["UNREAD"] === String(unread.length)
      ? []
      : [
          `${AUDIT_REPORT_FILE} needs UNREAD: ${unread.length}${unread.length ? `, for ${unread.join(", ")}` : ""}`,
        ]),
    ...(unread.length && header["ASSESSMENT"] === PASSED
      ? [`${PASSED} needs every source file read`]
      : []),
  ];
}

function countProblems(job: Job, confirmed: Ruling[]): string[] {
  const header = kv(pathIn(job, AUDIT_REPORT_FILE));
  const bySeverity = SEVERITIES.map((severity): [string, number] => [
    severity.toUpperCase(),
    confirmed.filter((ruling) => ruling.severity === severity).length,
  ]);
  const wanted: [string, number][] = [
    ["FINDINGS", confirmed.length],
    ["BLOCKERS", confirmed.filter((ruling) => SERIOUS.includes(ruling.severity)).length],
    ...bySeverity,
    ["REPRODUCED", attackedWith(job, "REPRODUCED").length],
  ];
  return wanted
    .filter(([name, count]) => header[name] !== String(count))
    .map(([name, count]) => `${AUDIT_REPORT_FILE} needs ${name}: ${count}`);
}

function assessmentProblems(said: string, confirmed: Ruling[]): string[] {
  if (!ASSESSMENTS.includes(said)) {
    return [`ASSESSMENT must be one of ${ASSESSMENTS.join(", ")}`];
  }
  const isSerious = confirmed.some((ruling) => SERIOUS.includes(ruling.severity));
  if (isSerious && !NEEDS_FIXES.includes(said)) {
    return [`a confirmed critical or high finding means ${NEEDS_FIXES.join(" or ")}`];
  }
  return said === PASSED && confirmed.length > 0 ? [`${PASSED} needs no confirmed finding`] : [];
}

function reportProblems(job: Job): string[] {
  const path = pathIn(job, AUDIT_REPORT_FILE);
  const confirmed = confirmedOf(job);
  const coverage = readCoverage(path, AUDIT_CATEGORIES, treeOf(job));
  return [
    ...statusProblem(job, AUDIT_REPORT_FILE, "READY"),
    ...readInvestigated(job).problems,
    ...attacksOf(job).problems,
    ...countProblems(job, confirmed),
    ...unreadProblems(job, unreadFiles(job)),
    ...assessmentProblems(kv(path)["ASSESSMENT"] ?? "", confirmed),
    ...coverage.problems,
    ...coverageMismatches(job, coverage.items, confirmed),
    ...owaspProblems(
      path,
      { confirmed: confirmedFindings(job, confirmed), coverage: coverage.items },
      treeOf(job),
    ),
    ...openProblems(job, AUDIT_REPORT_FILE),
  ];
}

const CHECKS: Record<string, (job: Job) => string[]> = {
  "threat-map": mapProblems,
  [TRACE_STAGE]: (job) => [
    ...readSecondLook(job, TRACE_STAGE).problems,
    ...traceProblems(pathIn(job, `${TRACE_STAGE}.md`), {
      entries: entriesOf(job).items.map((entry) => entry.path),
      spots: detectSpots(reviewFiles(job), treeOf(job)),
      tree: treeOf(job),
    }),
  ],
  [CHALLENGE_STAGE]: (job) => {
    const look = readSecondLook(job, CHALLENGE_STAGE);
    return [
      ...look.problems,
      ...challengeProblems(pathIn(job, `${CHALLENGE_STAGE}.md`), {
        findings: look.findings,
        tree: treeOf(job),
      }),
    ];
  },
  "follow-up": followUpProblems,
  disprove: (job) => [
    ...statusProblem(job, VERIFIED_FILE, "READY"),
    ...readVerdicts(job).problems,
    ...quoteProblems(pathIn(job, VERIFIED_FILE), treeOf(job)),
    ...rulingLeads(job).problems,
  ],
  [INVESTIGATE_STAGE]: investigateProblems,
  "attack-test": (job) => [
    ...statusProblem(job, ATTACKS_FILE, "DONE"),
    ...attacksOf(job).problems,
    ...openProblems(job, ATTACKS_FILE),
  ],
  remediate: (job) => [
    ...statusProblem(job, REMEDIATION_FILE, "READY"),
    ...planProblems(
      pathIn(job, REMEDIATION_FILE),
      confirmedOf(job).map((ruling) => ruling.id),
    ),
    ...openProblems(job, REMEDIATION_FILE),
  ],
  "audit-report": reportProblems,
};

/** Everything that stops a security audit from leaving its current stage. Empty means it may move on. */
export function auditProblems(job: Job): string[] {
  return job.stage in AUDIT_LANES ? laneProblems(job, job.stage) : (CHECKS[job.stage]?.(job) ?? []);
}

export function needAuditEvidence(job: Job): void {
  const problems = auditProblems(job);
  const more = problems.length - SHOWN_PROBLEMS;
  need(
    !problems.length,
    `${problems.slice(0, SHOWN_PROBLEMS).join("; ")}${more > 0 ? `; and ${more} more, see job audit-check ${job.id}` : ""}`,
  );
}
