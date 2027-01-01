import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  answer,
  inRoot,
  jobCli,
  makeRoot,
  removeRoot,
  src,
  writeConfig,
} from "../../tick/test/fixture.ts";
import { asHuman } from "../commands/test/fixture.ts";
import { BASE_ORDER, SKILLS_DIR } from "../pipeline/pipeline.ts";
import { AUDIT_CATEGORIES, AUDIT_LANES, FINDING_FIELDS } from "../logic/audit-format.ts";
import { OWASP_2025 } from "../logic/audit-owasp.ts";

const SOURCE = "src/invoices.ts";
const ROUTE = "src/api/route.ts";
const ENTRY = `- [entry] ${ROUTE} -> audit-access: no guard found`;
const READ = `- [read] ${ROUTE}:1 returns nothing private`;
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
const FIELD_TEXT: Record<string, string> = {
  Evidence: "VERIFIED (read) the query",
  CWE: "CWE-639",
};
const finding = (heading: string, omit = ""): string[] => [
  `### ${heading}`,
  ...FINDING_FIELDS.filter((field) => field !== omit).map(
    (field) => `- ${field}: ${FIELD_TEXT[field] ?? "text"}`,
  ),
];
const ACCESS_FINDING = `ACCESS-1 [high] access-control ${SOURCE}:2 Any user reads any invoice`;
const accessLane = (...found: string[]): string[] => [
  "STATUS: DONE",
  "",
  READ,
  covered("access-control", "findings"),
  covered("authentication"),
  covered("data-exposure"),
  ...found,
];

function start(id: string, ...map: string[]): void {
  expect(jobCli(root, ["create", id, "Audit the app", "--security"]).err).toBe("");
  write(id, "threat-map.md", "STATUS: READY", "", ENTRY, ...map);
  expect(advance(id).err).toBe("");
}

function passOtherLanes(id: string): void {
  for (const [lane, { categories }] of Object.entries(AUDIT_LANES)) {
    if (lane !== "audit-access") {
      write(id, `${lane}.md`, "STATUS: DONE", "", ...categories.map((name) => covered(name)));
      expect(advance(id).err).toBe("");
    }
  }
}

const TRACED = `- [traced] ${ROUTE}:1 returns an empty response`;
const traced = (...found: string[]): string[] => [
  "STATUS: DONE",
  "",
  TRACED,
  `- [read] ${SOURCE}:1 two constants`,
  ...found,
];
const held = (category: string): string =>
  `- [held] ${category}: a forged id, stopped at ${SOURCE}:1`;
const challenged = (): string[] => ["STATUS: DONE", "", ...AUDIT_CATEGORIES.map(held)];

function passSecondLook(id: string): void {
  write(id, "trace-flows.md", ...traced());
  expect(advance(id).err).toBe("");
  write(id, "challenge.md", ...challenged());
  expect(advance(id).err).toBe("");
}

function reachTrace(id: string, ...access: string[]): void {
  start(id);
  write(id, "audit-access.md", ...access);
  expect(advance(id).err).toBe("");
  passOtherLanes(id);
  expect(saved(id).stage).toBe("trace-flows");
}

function reachFollowUp(id: string, ...access: string[]): void {
  reachTrace(id, ...access);
  passSecondLook(id);
  expect(saved(id).stage).toBe("follow-up");
}

function reachInvestigate(id: string, ...rulings: string[]): void {
  reachFollowUp(id, ...accessLane(...finding(ACCESS_FINDING)));
  write(id, "follow-up.md", "STATUS: DONE");
  expect(advance(id).err).toBe("");
  write(id, "verified.md", "STATUS: READY", "", ...rulings);
  expect(advance(id).err).toBe("");
  expect(saved(id).stage).toBe("investigate");
}

const ATTACK_TEST = "scratch/attack-test/access-1.test.ts";
const PLAN = ["### ACCESS-1 Scope the lookup", "- Fix: a", "- Regression test: b", "- Job: c"];

function attack(id: string, ...results: string[]): void {
  mkdirSync(join(jobDir(id), "scratch", "attack-test"), { recursive: true });
  write(id, ATTACK_TEST, "expect(stolen).toBe(true);");
  write(id, "attacks.md", "STATUS: DONE", "", ...results);
}

function reachReport(id: string, ruling: string, result = ""): void {
  reachInvestigate(id, `- ACCESS-1 ${ruling} ${SOURCE}:2 traced`);
  write(id, "investigated.md", "STATUS: READY");
  expect(advance(id).err).toBe("");
  attack(id, ...(result ? [`- ACCESS-1 ${result}`] : []));
  expect(advance(id).err).toBe("");
  const isPlanned = ruling.startsWith("CONFIRMED") && !result.startsWith("REFUTED");
  write(id, "remediation.md", "STATUS: READY", "", ...(isPlanned ? PLAN : []));
  expect(advance(id).err).toBe("");
}

type Counts = {
  high?: number;
  reproduced?: number;
  unread?: number;
  assessment?: string;
  access?: string;
};
function report(id: string, counts: Counts = {}): void {
  const {
    high = 0,
    reproduced = 0,
    unread = 0,
    assessment = "NEEDS REMEDIATION",
    access = "findings",
  } = counts;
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
    `REPRODUCED: ${reproduced}`,
    `UNREAD: ${unread}`,
    `ASSESSMENT: ${assessment}`,
    "",
    ...AUDIT_CATEGORIES.map((name) => covered(name, name === "access-control" ? access : "passed")),
    ...OWASP_2025.map(({ id: code, name }) =>
      covered(`${code} ${name}`, code === "A01:2025" ? access : "passed"),
    ),
  );
}

beforeAll(() => {
  root = makeRoot({ git: true });
  writeConfig(root, { harness: "claude" });
  mkdirSync(join(root, "src"));
  mkdirSync(join(root, "src", "api"));
  writeFileSync(join(root, SOURCE), "export const one = 1;\nexport const two = 2;\n");
  writeFileSync(join(root, ROUTE), "export const GET = () => new Response();\n");
  git("add", "src");
  git("commit", "-qm", "init");
});
afterAll(() => removeRoot(root));

test("an audit goes from threat map to report, pinned to one commit, and leaves no worktree", () => {
  reachReport(
    "ok-1",
    "CONFIRMED [high]",
    `REPRODUCED ${ATTACK_TEST}:1 tenant B's invoice came back`,
  );
  const { review, worktree } = saved("ok-1");
  expect(review).toMatchObject({ mode: "audit", head_ref: "" });
  expect(review.head).toBe(git("rev-parse", "HEAD").stdout.toString().trim());
  expect(worktree).toContain(".worktrees/ok-1");
  report("ok-1", { high: 1 });
  expect(check("ok-1").err).toContain("report.md needs REPRODUCED: 1");
  report("ok-1", { high: 1, reproduced: 1 });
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
  expect(refusal("STATUS: DONE", "", READ, covered("access-control"))).toContain("data-exposure");
  expect(
    refusal(
      "STATUS: DONE",
      "",
      READ,
      "- [passed] access-control: looks fine",
      covered("data-exposure"),
    ),
  ).toContain("passed needs the path:line");
  expect(
    refusal(
      "STATUS: DONE",
      "",
      READ,
      covered("access-control").replace(":1", ":99"),
      covered("cors"),
    ),
  ).toContain("past the end of the file");
  expect(refusal(...accessLane())).toContain("says findings but lists none");
  expect(refusal(...accessLane(...finding(ACCESS_FINDING, "Impact")))).toContain("'Impact:'");
  expect(
    refusal(...accessLane(...finding(ACCESS_FINDING.replace(SOURCE, "src/gone.ts")))),
  ).toContain("src/gone.ts:2 is not a file in the audited commit");
  expect(
    refusal(...accessLane(...finding(ACCESS_FINDING.replace(SOURCE, "../../a.ts")))),
  ).toContain("is not a file in the audited commit");
  const vague = finding(ACCESS_FINDING).map((line) => line.replace("CWE-639", "broken access"));
  expect(refusal(...accessLane(...vague))).toContain("CWE starts with the closest id");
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
  reachFollowUp("rule-1", ...accessLane(...finding(ACCESS_FINDING)));
  write("rule-1", "follow-up.md", "STATUS: DONE");
  expect(advance("rule-1").err).toBe("");
  write("rule-1", "verified.md", "STATUS: READY", "");
  expect(check("rule-1").err).toContain("no ruling for ACCESS-1");
  const ruling = `- ACCESS-1 CONFIRMED [high] ${SOURCE}:2 traced`;
  write("rule-1", "verified.md", "STATUS: READY", "", ruling, ruling.replace("1 C", "9 C"));
  expect(check("rule-1").err).toContain("ACCESS-9 is not something this file has to rule on");
  write("rule-1", "verified.md", "STATUS: READY", "", ruling);
  expect(advance("rule-1").code).toBe(0);
});

const QUOTED = [`~~~${SOURCE}:1-2`, "export const one = 1;", "export const two = 2;", "~~~"];
const TOO_LONG = [`~~~${SOURCE}:1-2`, ...Array.from({ length: 11 }, () => "x"), "~~~"];

test("a ruling may quote its code, a long quote is refused, and old rulings need none", () => {
  const ruling = `- ACCESS-1 CONFIRMED [high] ${SOURCE}:2 traced`;
  reachFollowUp("quote-1", ...accessLane(...finding(ACCESS_FINDING)));
  write("quote-1", "follow-up.md", "STATUS: DONE");
  expect(advance("quote-1").err).toBe("");
  const lead = `- [lead] RULE-L1 csrf ${SOURCE}:1 no token check on this path`;
  write("quote-1", "verified.md", "STATUS: READY", "", ruling, ...TOO_LONG, lead);
  expect(check("quote-1").err).toContain("ACCESS-1: quotes 11 lines");
  expect(advance("quote-1").code).not.toBe(0);
  write("quote-1", "verified.md", "STATUS: READY", "", ruling, lead);
  expect(check("quote-1").err).toBe("");
  write("quote-1", "verified.md", "STATUS: READY", "", ruling, ...QUOTED, lead);
  expect(advance("quote-1").err).toBe("");
  const confirmed = `- RULE-L1 CONFIRMED [low] ${SOURCE}:1 nothing checks it`;
  const described = finding(`RULE-L1 [low] csrf ${SOURCE}:1 No token check`);
  const settle = (...quoted: string[]) =>
    write("quote-1", "investigated.md", "STATUS: READY", "", confirmed, ...quoted, ...described);
  settle(...TOO_LONG);
  expect(check("quote-1").err).toContain("RULE-L1: quotes 11 lines");
  settle(...QUOTED);
  expect(advance("quote-1").err).toBe("");
  expect(saved("quote-1").stage).toBe("attack-test");
});

test("a report cannot understate a confirmed finding, or leave anything open", () => {
  reachReport("rep-1", "CONFIRMED [high]", `NOT-RUNNABLE ${SOURCE}:2 needs the real bucket`);
  report("rep-1", { high: 0 });
  expect(check("rep-1").err).toContain("report.md needs FINDINGS: 1");
  report("rep-1", { high: 1, assessment: "PASSED REVIEWED CONTROLS" });
  expect(check("rep-1").err).toContain("a confirmed critical or high finding means");
  report("rep-1", { high: 1, access: "passed" });
  expect(check("rep-1").err).toContain("the evidence says findings");
  report("rep-1", { high: 1 });
  expect(check("rep-1").code).toBe(0);
  const path = join(jobDir("rep-1"), "report.md");
  const done = readFileSync(path, "utf8");
  const headings = [
    "## Potential risks",
    "## Not reviewed",
    "## Still to check",
    "## Open questions",
    "## Leads noticed but not ruled on",
  ];
  for (const heading of headings) {
    writeFileSync(path, `${done}\n${heading}\n`);
    expect(check("rep-1").err).toContain(
      `may leave nothing open, settle it or remove it: ${heading}`,
    );
  }
  writeFileSync(path, done.replace("[passed] csrf", "[not-reviewed] csrf"));
  expect(check("rep-1").err).toContain("csrf");
});

test("a report rules on all ten OWASP categories, and the CWEs of its findings decide which failed", () => {
  reachReport("owasp-1", "CONFIRMED [high]", `NOT-RUNNABLE ${SOURCE}:2 needs the real bucket`);
  report("owasp-1", { high: 1 });
  expect(check("owasp-1").err).toBe("");
  const path = join(jobDir("owasp-1"), "report.md");
  const done = readFileSync(path, "utf8");
  const refusal = (from: string | RegExp, to: string): string => {
    writeFileSync(path, done.replace(from, to));
    return check("owasp-1").err;
  };
  expect(refusal(/^.*A09:2025.*\n/m, "")).toContain("no ruling for A09:2025");
  const wrong: [string, string, string][] = [
    ["A01:2025", "findings", "passed"],
    ["A04:2025", "passed", "findings"],
    ["A09:2025", "passed", "not-applicable"],
    ["A10:2025", "passed", "needs-investigation"],
  ];
  for (const [code, right, said] of wrong) {
    expect(refusal(`[${right}] ${code}`, `[${said}] ${code}`)).toContain(
      `${code} is ${said} in the report, but the evidence says ${right}`,
    );
  }
  expect(refusal(/A07:2025.*$/m, "A07:2025 Authentication Failures: looks fine")).toContain(
    "A07:2025: passed needs the path:line",
  );
});

test("a finding whose CWE OWASP does not map still fails the OWASP category of its audit category", () => {
  const unmapped = finding(ACCESS_FINDING).map((line) => line.replace("CWE-639", "CWE-770"));
  reachReport("owasp-2", "CONFIRMED [high]", `NOT-RUNNABLE ${SOURCE}:2 needs the real bucket`);
  write("owasp-2", "audit-access.md", ...accessLane(...unmapped));
  report("owasp-2", { high: 1 });
  expect(check("owasp-2").err).toBe("");
});

test("an OWASP category is not applicable only when every audit category behind it is", () => {
  reachReport("owasp-3", "CONFIRMED [high]", `NOT-RUNNABLE ${SOURCE}:2 needs the real bucket`);
  report("owasp-3", { high: 1 });
  const absent = (name: string): void => {
    for (const file of ["audit-hardening.md", "report.md"]) {
      const path = join(jobDir("owasp-3"), file);
      writeFileSync(
        path,
        readFileSync(path, "utf8").replace(`[passed] ${name}`, `[not-applicable] ${name}`),
      );
    }
  };
  absent("integrity");
  expect(check("owasp-3").err).toContain("the evidence says not-applicable");
  absent("A08:2025");
  expect(check("owasp-3").err).toBe("");
});

test("the trace accounts for every entry point and every risky line, and its findings are ruled on", () => {
  reachTrace("trace-1", ...accessLane(...finding(ACCESS_FINDING)));
  write("trace-1", "trace-flows.md", "STATUS: DONE");
  expect(check("trace-1").err).toContain(`${ROUTE} takes input and has no [traced] line`);
  write("trace-1", "trace-flows.md", ...traced("- [traced] somewhere it is fine"));
  expect(check("trace-1").err).toContain("not a traced line");
  const flaw = finding(`TRACE-1 [high] calculations ${SOURCE}:2 The total is wrong`);
  write("trace-1", "trace-flows.md", ...traced(...flaw));
  expect(advance("trace-1").err).toBe("");
  write("trace-1", "challenge.md", ...challenged());
  expect(advance("trace-1").err).toBe("");
  write("trace-1", "follow-up.md", "STATUS: DONE");
  expect(advance("trace-1").err).toBe("");
  write("trace-1", "verified.md", "STATUS: READY", `- ACCESS-1 DROPPED [high] ${SOURCE}:2 x`);
  expect(check("trace-1").err).toContain("no ruling for TRACE-1");
});

test("a challenge attacks every category, and says what stopped it or what it broke", () => {
  reachTrace("chal-1", ...accessLane(...finding(ACCESS_FINDING)));
  write("chal-1", "trace-flows.md", ...traced());
  expect(advance("chal-1").err).toBe("");
  const refusal = (from: string, to: string, ...found: string[]): string => {
    const lines = challenged().map((line) => (line === from ? to : line));
    write("chal-1", "challenge.md", ...lines, ...found);
    return check("chal-1").err;
  };
  expect(refusal(held("cors"), "")).toContain("no ruling for cors");
  expect(refusal(held("cors"), "- [held] cors: looks fine")).toContain(
    "cors: held needs the path:line that stopped the attack",
  );
  expect(refusal(held("cors"), "- [broken] cors: it is open")).toContain("name its CHAL finding");
  const flaw = finding(`CHAL-1 [high] cors ${SOURCE}:2 Any site reads the invoices`);
  expect(refusal("", "", ...flaw)).toContain("cors has a CHAL finding, so it is broken");
  expect(refusal(held("cors"), "- [broken] cors: CHAL-1", ...flaw)).toBe("");
});

test("the report counts the source files nobody opened, and cannot pass with one left", () => {
  reachReport("read-1", "DROPPED [high]");
  const path = join(jobDir("read-1"), "trace-flows.md");
  writeFileSync(
    path,
    readFileSync(path, "utf8").replace(`- [read] ${SOURCE}:1 two constants\n`, ""),
  );
  const passed = { access: "passed", assessment: "PASSED REVIEWED CONTROLS" };
  report("read-1", passed);
  expect(check("read-1").err).toContain(`report.md needs UNREAD: 1, for ${SOURCE}`);
  report("read-1", { ...passed, unread: 1 });
  expect(check("read-1").err).toContain("PASSED REVIEWED CONTROLS needs every source file read");
  report("read-1", { access: "passed", assessment: "READY FOR MORE TESTING", unread: 1 });
  expect(check("read-1").err).toBe("");
});

test("a report cannot pass a category that no lane ruled on", () => {
  reachReport("old-1", "CONFIRMED [high]", `NOT-RUNNABLE ${SOURCE}:2 needs the real bucket`);
  report("old-1", { high: 1 });
  rmSync(join(jobDir("old-1"), "audit-hardening.md"));
  expect(check("old-1").err).toContain("no lane ruled on cryptography");
});

test("every CWE of the OWASP Top 10 2025 is in the checklist of an audit category", () => {
  const folder = join(SKILLS_DIR, "security-review", "references");
  const files = readdirSync(folder).filter((file) => file !== "diff.md");
  const checklists = files.flatMap((file) =>
    readFileSync(join(folder, file), "utf8").split(/^## /m).slice(1),
  );
  const names = checklists.map((text) => /^`(?<name>[a-z-]+)`/.exec(text)?.groups?.["name"] ?? "");
  expect(names.toSorted()).toEqual(AUDIT_CATEGORIES.toSorted());
  const named = new Set(
    checklists.flatMap(
      (text) => /^\*\*CWEs:\*\* (?<ids>.*)$/m.exec(text)?.groups?.["ids"]?.split(", ") ?? [],
    ),
  );
  const wanted = OWASP_2025.flatMap(({ cwes }) => cwes);
  expect(OWASP_2025).toHaveLength(10);
  expect(new Set(wanted).size).toBe(249);
  expect(OWASP_2025.flatMap(({ categories }) => categories).toSorted()).toEqual(
    AUDIT_CATEGORIES.toSorted(),
  );
  expect(wanted.filter((cwe) => !named.has(cwe))).toEqual([]);
});

test("the skill's lane table is the one the engine enforces", () => {
  const skill = readFileSync(join(SKILLS_DIR, "security-review", "SKILL.md"), "utf8");
  for (const [lane, { categories }] of Object.entries(AUDIT_LANES)) {
    const row = skill.split("\n").find((line) => line.startsWith(`| \`${lane}\``)) ?? "";
    expect(row.match(/[a-z-]{2,}/g)).toEqual([lane, ...categories]);
  }
});

test("the threat map lists every file that takes input, and its lanes read each one", () => {
  expect(jobCli(root, ["create", "map-1", "Audit", "--security"]).err).toBe("");
  write("map-1", "threat-map.md", "STATUS: READY");
  expect(check("map-1").err).toContain(`${ROUTE} takes input and has no [entry] line`);
  write("map-1", "threat-map.md", "STATUS: READY", ENTRY.replace("audit-access", "audit-gone"));
  expect(check("map-1").err).toContain("audit-gone is not a lane of this audit");
  write("map-1", "threat-map.md", "STATUS: READY", ENTRY, "## Unknown", "- is the CDN on?");
  expect(check("map-1").err).toContain("nobody would settle this");
  write("map-1", "threat-map.md", "STATUS: READY", ENTRY);
  expect(advance("map-1").err).toBe("");
  const lane = accessLane(...finding(ACCESS_FINDING));
  write("map-1", "audit-access.md", ...lane.filter((line) => line !== READ));
  expect(check("map-1").err).toContain(`${ROUTE} is yours and has no [read] line`);
});

test("a lane cannot leave a loose note, and every lead has to be settled", () => {
  start("lead-1", "- [lead] MAP-L1 cors src/invoices.ts:1 is the CDN on?");
  const lead = `- [lead] ACCESS-L1 calculations ${SOURCE}:2 is the total rounded twice?`;
  const lane = accessLane(...finding(ACCESS_FINDING));
  write("lead-1", "audit-access.md", ...lane, "## Notes", "- the total looks odd");
  expect(check("lead-1").err).toContain("nobody would settle this");
  const open = lane.map((line) => line.replace("[passed]", "[needs-investigation]"));
  write("lead-1", "audit-access.md", ...open, lead);
  expect(check("lead-1").err).toContain(
    "data-exposure is needs-investigation, so it needs a [lead]",
  );
  write("lead-1", "audit-access.md", ...lane, "## Leads", lead);
  expect(advance("lead-1").err).toBe("");
  passOtherLanes("lead-1");
  passSecondLook("lead-1");
  const followUp = (...lines: string[]) =>
    write("lead-1", "follow-up.md", "STATUS: DONE", "", ...lines);
  const closed = `- MAP-L1 CLOSED ${SOURCE}:1 no route sets CORS`;
  followUp(closed);
  expect(check("lead-1").err).toContain("no ruling for ACCESS-L1");
  followUp(closed, "- ACCESS-L1 FINDING FOLLOW-1");
  expect(check("lead-1").err).toContain("FOLLOW-1 is not a finding of this audit");
  followUp(closed, `- ACCESS-L1 CLOSED ${SOURCE}:99 fine`);
  expect(check("lead-1").err).toContain("past the end of the file");
  const total = finding(`FOLLOW-1 [low] calculations ${SOURCE}:2 The total is rounded twice`);
  followUp(closed, "- ACCESS-L1 FINDING FOLLOW-1", ...total, "## Notes");
  expect(check("lead-1").err).toContain("may leave nothing open");
  followUp(closed, "- ACCESS-L1 FINDING FOLLOW-1", ...total);
  expect(advance("lead-1").err).toBe("");
  write("lead-1", "verified.md", "STATUS: READY", `- ACCESS-1 DROPPED [high] ${SOURCE}:2 x`);
  expect(check("lead-1").err).toContain("no ruling for FOLLOW-1");
});

test("a potential risk ends as confirmed or dropped, and a new lead gets a full finding", () => {
  const lead = `- [lead] RULE-L1 csrf ${SOURCE}:1 no token check on this path`;
  reachInvestigate("risk-1", `- ACCESS-1 UNVERIFIABLE [high] ${SOURCE}:2 needs a setting`, lead);
  const settle = (...lines: string[]) =>
    write("risk-1", "investigated.md", "STATUS: READY", "", ...lines);
  const risk = `- ACCESS-1 CONFIRMED [high] ${SOURCE}:2 unsafe when the setting is off`;
  const dropped = `- RULE-L1 DROPPED [low] ${SOURCE}:1 the framework checks it`;
  settle(risk);
  expect(check("risk-1").err).toContain("no ruling for RULE-L1");
  settle(risk.replace("CONFIRMED", "UNVERIFIABLE"), dropped);
  expect(check("risk-1").err).toContain("ACCESS-1 must end as CONFIRMED or DROPPED");
  settle(risk, dropped.replace(":1 ", ":99 "));
  expect(check("risk-1").err).toContain("past the end of the file");
  settle(risk, dropped, "## Potential risks");
  expect(check("risk-1").err).toContain("may leave nothing open");
  settle(risk, dropped.replace("DROPPED", "CONFIRMED"));
  expect(check("risk-1").err).toContain("RULE-L1 is a new confirmed finding");
  settle(
    risk,
    dropped.replace("DROPPED", "CONFIRMED"),
    ...finding(`RULE-L1 [low] csrf ${SOURCE}:1 No token check`),
  );
  expect(advance("risk-1").err).toBe("");
  attack("risk-1", `- ACCESS-1 REPRODUCED ${ATTACK_TEST}:1 it leaked`);
  expect(check("risk-1").err).toContain("no ruling for RULE-L1");
});

test("an audit asks the user once, and a blank answer then counts as unsafe", () => {
  reachInvestigate("ask-1", `- ACCESS-1 UNVERIFIABLE [high] ${SOURCE}:2 needs a setting`);
  const question = ["### ACCESS-1 Is the bucket public?", "- Where to look: the bucket page"];
  write("ask-1", "questions.md", ...question, "- Unsafe if: yes", "- Answer:");
  write("ask-1", "investigated.md", "STATUS: READY", `- ACCESS-1 CONFIRMED [high] ${SOURCE}:2 x`);
  expect(check("ask-1").err).toContain("the user has not answered yet");
  write("ask-1", "blocked.md", "STATUS: BLOCKED", "one question");
  expect(advance("ask-1").err).toBe("");
  expect(saved("ask-1").stage).toBe("needs-human");
  const shown = inRoot(
    root,
    `import { needsYou } from ${src("job/logic/human.ts")};
     import { loadJob } from ${src("job/state.ts")};
     console.log(JSON.stringify(needsYou(loadJob("ask-1"))));`,
  );
  expect(answer(shown)).toMatchObject({ action: "Continue the audit", files: "questions.md" });
  expect(asHuman(root, `cmdUnblock("ask-1");`).err).toBe("");
  expect(saved("ask-1").stage).toBe("investigate");
  expect(advance("ask-1").err).toBe("");
  expect(saved("ask-1").stage).toBe("attack-test");
});

test("an attack cites the test that ran, and a refuted finding leaves the report", () => {
  reachInvestigate("run-1", `- ACCESS-1 CONFIRMED [high] ${SOURCE}:2 traced`);
  write("run-1", "investigated.md", "STATUS: READY");
  expect(advance("run-1").err).toBe("");
  attack("run-1");
  expect(check("run-1").err).toContain("no ruling for ACCESS-1");
  attack("run-1", "- ACCESS-1 REPRODUCED scratch/gone.test.ts:1 it leaked");
  expect(check("run-1").err).toContain("cite the test you ran");
  attack("run-1", `- ACCESS-1 REFUTED ${ATTACK_TEST}:1 it was refused`);
  expect(check("run-1").err).toContain("the path:line of the control that stopped the attack");
  reachReport("run-2", "CONFIRMED [high]", `REFUTED ${ATTACK_TEST}:1 stopped by ${SOURCE}:1`);
  report("run-2", { access: "passed", assessment: "PASSED REVIEWED CONTROLS" });
  expect(advance("run-2").err).toBe("");
});

test("a dropped finding lets its category pass", () => {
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

test("no audit stage can be removed, and a saved order without one gets it back", () => {
  const pipeline = join(root, ".planning", "alphonse", "pipeline.json");
  const removed = jobCli(root, ["pipeline", "propose", "remove", "security", "audit-payments"]);
  expect(removed.err).toContain("audit-payments cannot be removed");
  const order = {
    security: ["threat-map", "audit-ai-files", "audit-access", "disprove", "audit-report"],
  };
  writeFileSync(pipeline, JSON.stringify({ order, stages: [] }));
  expect(jobCli(root, ["pipeline", "check"]).err).toBe("");
  const shown = jobCli(root, ["pipeline", "show"]).out;
  const stages = /^security: (?<stages>.*)$/m.exec(shown)?.groups?.["stages"]?.split(" > ") ?? [];
  expect(stages.toSorted()).toEqual([...(BASE_ORDER["security"] ?? []), "ready"].toSorted());
  expect(stages.indexOf("follow-up")).toBeGreaterThan(stages.indexOf("audit-access"));
});
