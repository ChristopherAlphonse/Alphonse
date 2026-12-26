import { afterEach, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stagePrompt } from "../../../tick/run/prompt.ts";
import {
  answer,
  inRoot,
  jobCli,
  makeRoot,
  removeRoot,
  src,
  writeConfig,
} from "../../../tick/test/fixture.ts";
import {
  projectSkillProblems,
  projectSkills,
  projectSkillsPrompt,
  skillDescription,
} from "../project-skills.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    removeRoot(root);
  }
});

function project(
  stageSkills?: unknown,
  skills: Record<string, string> = {},
  harness = "claude",
): string {
  const root = makeRoot();
  roots.push(root);
  writeConfig(root, { harness, stage_skills: stageSkills });
  for (const [folder, text] of Object.entries(skills)) {
    mkdirSync(join(root, folder), { recursive: true });
    writeFileSync(join(root, folder, "SKILL.md"), text);
  }
  return root;
}

const API = "---\nname: api\ndescription: How our API is shaped.\n---\n\nSECRET BODY TEXT\n";

test("a stage is told a skill's name, summary and path, never its text", () => {
  const root = project({ build: ["api"] }, { ".opencode/skills/api": API });
  const prompt = projectSkillsPrompt(root, "build");
  expect(prompt).toContain("api (.opencode/skills/api/SKILL.md): How our API is shaped.");
  expect(prompt).toContain("these rules win");
  expect(prompt).not.toContain("SECRET BODY TEXT");
  expect(projectSkillsPrompt(root, "spec")).toBe("");
});

test("Alphonse's own project folder wins over a CLI's folder of the same skill", () => {
  const root = project(
    { build: ["api"] },
    { ".claude/skills/api": API, ".planning/alphonse/skills/api": API },
  );
  expect(projectSkills(root, "build").map(({ path }) => path)).toEqual([
    ".planning/alphonse/skills/api/SKILL.md",
  ]);
});

test("the summary is read from a plain, quoted or folded description, and cut when long", () => {
  expect(skillDescription('---\ndescription: "Quoted: yes"\n---\n')).toBe("Quoted: yes");
  expect(skillDescription("---\ndescription: >\n  Two\n  lines.\nname: x\n---\n")).toBe(
    "Two lines.",
  );
  expect(skillDescription("no front matter")).toBe("");
  expect(skillDescription(`---\ndescription: ${"a".repeat(500)}\n---\n`)).toHaveLength(161);
});

test("an unknown stage, a missing skill and a path in place of a name are each reported", () => {
  const root = project(
    { biuld: ["api"], build: ["gone", "../api"] },
    { ".claude/skills/api": API },
  );
  const problems = projectSkillProblems(root);
  expect(problems).toHaveLength(3);
  expect(problems[0]).toContain("biuld is not a stage");
  expect(problems[1]).toContain("no skill named 'gone' for build");
  expect(problems[2]).toContain("no skill named '../api' for build");
  expect(projectSkills(root, "build")).toEqual([]);
});

test("a stage_skills value of the wrong shape is refused", () => {
  expect(() => projectSkills(project(["api"]), "build")).toThrow("stage_skills must map");
  expect(() => projectSkills(project({ build: "api" }), "build")).toThrow("stage_skills must map");
});

test("job pipeline check fails on a bad entry and passes on a good one", () => {
  const bad = jobCli(project({ build: ["gone"] }), ["pipeline", "check"]);
  expect(bad.code).not.toBe(0);
  expect(bad.err).toContain("no skill named 'gone'");
  const good = project({ build: ["api"] }, { ".kiro/skills/api": API });
  expect(jobCli(good, ["pipeline", "check"]).out.trim()).toBe("ok");
});

test("the skill reaches the stage agent on every CLI and the loop brief, and changes the stamp", () => {
  const read = (root: string) =>
    answer(
      inRoot(
        root,
        `import { opencodeStageAgents, stageFiles } from ${src("tick/files/agents.ts")};
         import { stagePrompt } from ${src("tick/run/prompt.ts")};
         import { stamp } from ${src("tick/files/stamp.ts")};
         console.log(JSON.stringify({
           claude: stageFiles("claude")[".claude/agents/alphonse-build.md"],
           kiro: stageFiles("kiro")[".kiro/agents/alphonse-build.json"],
           opencode: JSON.stringify(opencodeStageAgents()["alphonse-build"]),
           loop: stagePrompt("fx-1", "build", "x", "job part"),
           stamp: stamp(),
         }));`,
      ),
    );
  const mark = "api (.claude/skills/api/SKILL.md)";
  const withSkill = read(project({ build: ["api"] }, { ".claude/skills/api": API }));
  for (const where of ["claude", "kiro", "opencode", "loop"]) {
    expect(`${where} ${String(withSkill[where]).includes(mark)}`).toBe(`${where} true`);
  }
  expect(withSkill.loop.indexOf(mark)).toBeLessThan(withSkill.loop.indexOf("For this job"));
  expect(read(project()).stamp).not.toBe(withSkill.stamp);
});

test("a project without stage_skills gets no extra prompt text", () => {
  expect(stagePrompt("fx-1", "build", "x")).not.toContain("Project skills");
});

test("repair follows the build stage's skills until it is given its own", () => {
  const skills = { ".claude/skills/api": API, ".claude/skills/fix": API };
  const shared = project({ build: ["api"] }, skills);
  expect(projectSkills(shared, "repair").map(({ name }) => name)).toEqual(["api"]);
  expect(projectSkillProblems(shared)).toEqual([]);
  const own = project({ build: ["api"], repair: ["fix"] }, skills);
  expect(projectSkills(own, "repair").map(({ name }) => name)).toEqual(["fix"]);
  expect(projectSkillProblems(own)).toEqual([]);
});
