import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { jobCli, makeRoot, removeRoot, writeConfig } from "../../tick/test/fixture.ts";
import { AUDIT_CATEGORIES, AUDIT_LANES, FINDING_FIELDS } from "../logic/audit-format.ts";

const SOURCE = "src/invoices.ts";
let root = "";

const git = (...args: string[]) => Bun.spawnSync(["git", ...args], { cwd: root });
const jobDir = (id: string) => join(root, ".planning", "alphonse", "jobs", id);
const write = (id: string, name: string, ...lines: string[]) =>
  writeFileSync(join(jobDir(id), name), `${lines.join("\n")}\n`);
const saved = (id: string) => JSON.parse(readFileSync(join(jobDir(id), "job.json"), "utf8"));
const advance = (id: string) => jobCli(root, ["advance", id, "auto"]);
const check = (id: string) => jobCli(root, ["audit-check", id]);

const covered = (category: string, status = "passed"): string =>
  `- [${status}] ${category}: ${SOURCE}:1 the control was read`;
const finding = (heading: string, omit = ""): string[] => [
  `### ${heading}`,
  ...FINDING_FIELDS.filter((field) => field !== omit).map((field) =>
    field === "Evidence" ? "- Evidence: VERIFIED (read) the query" : `- ${field}: text`,
  ),
];
const ACCESS_FINDING = `ACCESS-1 [high] access-control ${SOURCE}:2 Any user reads any invoice`;
const accessLane = (...found: string[]): string[] => [
  "STATUS: DONE",
  "",
  covered("access-control", "findings"),
  covered("data-exposure"),
  ...found,
];

function start(id: string): void {
  expect(jobCli(root, ["create", id, "Audit the app", "--security"]).err).toBe("");
  write(id, "threat-map.md", "STATUS: READY");
  expect(advance(id).code).toBe(0);
}

function passOtherLanes(id: string): void {
  for (const [lane, { categories }] of Object.entries(AUDIT_LANES)) {
    if (lane !== "audit-access") {
      write(id, `${lane}.md`, "STATUS: DONE", "", ...categories.map((name) => covered(name)));
      expect(advance(id).err).toBe("");
    }
  }
}

function reachReport(id: string, ruling: string): void {
  start(id);
  write(id, "audit-access.md", ...accessLane(...finding(ACCESS_FINDING)));
  expect(advance(id).err).toBe("");
  passOtherLanes(id);
  write(id, "verified.md", "STATUS: READY", "", `- ACCESS-1 ${ruling} ${SOURCE}:2 traced`);
  expect(advance(id).err).toBe("");
  const plan = ruling.startsWith("CONFIRMED")
    ? ["### ACCESS-1 Scope the lookup", "- Fix: a", "- Regression test: b", "- Job: c"]
    : [];
  write(id, "remediation.md", "STATUS: READY", "", ...plan);
  expect(advance(id).err).toBe("");
}

type Counts = { high?: number; potential?: number; assessment?: string; access?: string };
function report(id: string, counts: Counts = {}): void {
  const { high = 0, potential = 0, assessment = "NEEDS REMEDIATION", access = "findings" } = counts;
  write(
    id,
    "report.md",
    "STATUS: READY",
    `FINDINGS: ${high}`,
    `BLOCKERS: ${high}`,
    "CRITICAL: 0",
    `HIGH: ${high}`,
    "MEDIUM: 0",
    "LOW: 0",
    `POTENTIAL: ${potential}`,
    `ASSESSMENT: ${assessment}`,
    "",
    ...AUDIT_CATEGORIES.map((name) => covered(name, name === "access-control" ? access : "passed")),
  );
}

beforeAll(() => {
  root = makeRoot({ git: true });
  writeConfig(root, { harness: "claude" });
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, SOURCE), "export const one = 1;\nexport const two = 2;\n");
  git("add", "src");
  git("commit", "-qm", "init");
});
afterAll(() => removeRoot(root));

test("an audit goes from threat map to report, pinned to one commit, and leaves no worktree", () => {
  reachReport("ok-1", "CONFIRMED [high]");
  const { review, worktree } = saved("ok-1");
  expect(review).toMatchObject({ mode: "audit", head_ref: "" });
  expect(review.head).toBe(git("rev-parse", "HEAD").stdout.toString().trim());
  expect(worktree).toContain(".worktrees/ok-1");
  report("ok-1", { high: 1 });
  expect(check("ok-1").out).toContain("ok: audit-report may move on");
  expect(advance("ok-1").code).toBe(0);
  expect(saved("ok-1")).toMatchObject({ stage: "ready", worktree: null });
});

test("a lane file is refused until every category and every finding holds up", () => {
  start("lane-1");
  const refusal = (...lines: string[]): string => {
    write("lane-1", "audit-access.md", ...lines);
    const result = check("lane-1");
    expect(result.code).toBe(1);
    expect(advance("lane-1").code).toBe(1);
    return result.err;
  };
  expect(refusal("STATUS: DONE", "", covered("access-control"))).toContain("data-exposure");
  expect(
    refusal("STATUS: DONE", "", "- [passed] access-control: looks fine", covered("data-exposure")),
  ).toContain("passed needs the path:line");
  expect(
    refusal("STATUS: DONE", "", covered("access-control").replace(":1", ":99"), covered("cors")),
  ).toContain("past the end of the file");
  expect(refusal(...accessLane())).toContain("says findings but lists none");
  expect(refusal(...accessLane(...finding(ACCESS_FINDING, "Impact")))).toContain("'Impact:'");
  expect(
    refusal(...accessLane(...finding(ACCESS_FINDING.replace(SOURCE, "src/gone.ts")))),
  ).toContain("src/gone.ts:2 is not a file in the audited commit");
  expect(
    refusal(...accessLane(...finding(ACCESS_FINDING.replace(SOURCE, "../../a.ts")))),
  ).toContain("is not a file in the audited commit");
  expect(refusal(...accessLane("### Any user reads any invoice"))).toContain(
    "not a finding heading",
  );
  expect(saved("lane-1").stage).toBe("audit-access");
});

test("quoted source in a fence is never read as a finding", () => {
  start("fence-1");
  const quoted = ["```md", "### not a finding", "- [passed] cors: nothing", "```"];
  write("fence-1", "audit-access.md", ...accessLane(...finding(ACCESS_FINDING), ...quoted));
  expect(check("fence-1").err).toBe("");
});

test("every finding needs one independent ruling, and only real ones", () => {
  start("rule-1");
  write("rule-1", "audit-access.md", ...accessLane(...finding(ACCESS_FINDING)));
  advance("rule-1");
  passOtherLanes("rule-1");
  write("rule-1", "verified.md", "STATUS: READY", "");
  expect(check("rule-1").err).toContain("no ruling for ACCESS-1");
  const ruling = `- ACCESS-1 CONFIRMED [high] ${SOURCE}:2 traced`;
  write("rule-1", "verified.md", "STATUS: READY", "", ruling, ruling.replace("1 C", "9 C"));
  expect(check("rule-1").err).toContain("ACCESS-9 is not a finding of this audit");
  write("rule-1", "verified.md", "STATUS: READY", "", ruling);
  expect(advance("rule-1").code).toBe(0);
  write("rule-1", "remediation.md", "STATUS: READY");
  expect(check("rule-1").err).toContain("no fix planned for ACCESS-1");
});

test("a report cannot understate a confirmed finding", () => {
  reachReport("rep-1", "CONFIRMED [high]");
  report("rep-1", { high: 0 });
  expect(check("rep-1").err).toContain("report.md needs FINDINGS: 1");
  report("rep-1", { high: 1, assessment: "PASSED REVIEWED CONTROLS" });
  expect(check("rep-1").err).toContain("a confirmed critical or high finding means");
  report("rep-1", { high: 1, access: "passed" });
  expect(check("rep-1").err).toContain("the evidence says findings");
});

test("an unverifiable finding keeps its category open, and a dropped one may pass", () => {
  reachReport("open-1", "UNVERIFIABLE [high]");
  report("open-1", { potential: 1, access: "passed", assessment: "PASSED REVIEWED CONTROLS" });
  expect(check("open-1").err).toContain("the evidence says needs-investigation");
  report("open-1", {
    potential: 1,
    access: "needs-investigation",
    assessment: "PASSED REVIEWED CONTROLS",
  });
  expect(check("open-1").err).toContain("no category left open");
  reachReport("drop-1", "DROPPED [high]");
  report("drop-1", { access: "passed", assessment: "PASSED REVIEWED CONTROLS" });
  expect(advance("drop-1").code).toBe(0);
});

test("an edit to the audited tree parks the audit on the user", () => {
  start("edit-1");
  writeFileSync(join(saved("edit-1").worktree, SOURCE), "export {};\n");
  expect(advance("edit-1").code).toBe(1);
  expect(saved("edit-1")).toMatchObject({ stage: "needs-human" });
});

test("a bad ref is refused and leaves no job, and audit-check is only for audits", () => {
  expect(jobCli(root, ["create", "bad-1", "Audit", "--security", "no-such-ref"]).err).toContain(
    "unknown ref no-such-ref",
  );
  expect(jobCli(root, ["create", "pv-1", "Prove it", "--prove"]).code).toBe(0);
  expect(check("pv-1").err).toContain("pv-1 is not a security audit");
});

test("a pipeline without a lane reports its categories as not-reviewed, and needs one lane", () => {
  const pipeline = join(root, ".planning", "alphonse", "pipeline.json");
  const order = (...lanes: string[]) =>
    writeFileSync(
      pipeline,
      JSON.stringify({
        order: { security: ["threat-map", ...lanes, "disprove", "audit-report"] },
        stages: [],
      }),
    );
  order();
  expect(jobCli(root, ["pipeline", "check"]).err).toContain("at least one audit lane");
  order("audit-access");
  start("one-1");
  write(
    "one-1",
    "audit-access.md",
    "STATUS: DONE",
    "",
    covered("access-control"),
    covered("data-exposure"),
  );
  advance("one-1");
  write("one-1", "verified.md", "STATUS: READY");
  expect(advance("one-1").err).toBe("");
  report("one-1", { access: "passed", assessment: "READY FOR MORE TESTING" });
  expect(check("one-1").err).toContain("payments is passed in the report");
  expect(check("one-1").err).toContain("the evidence says not-reviewed");
});
