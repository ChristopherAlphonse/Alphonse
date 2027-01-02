import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { answer, inRoot, makeRoot, removeRoot, src, writeConfig } from "../../tick/test/fixture.ts";

const EXECUTABLE = 0o755;
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    removeRoot(root);
  }
});

/** Runs `body` where `sbx` is a stand-in and the project's claude sandbox is on record. */
function inSbxProject(body: string, shell: Record<string, string>): string[] {
  const root = makeRoot({ git: true });
  const bin = makeRoot();
  roots.push(root, bin);
  writeConfig(root, { harness: "claude", compact_at: 50, sandbox: { runner: "sbx" } });
  for (const name of ["sbx", "claude"]) {
    const path = join(bin, name);
    writeFileSync(path, `#!/bin/sh\nprintf '%s\\n' "$@" >> ${join(bin, "args")}\n`);
    chmodSync(path, EXECUTABLE);
  }
  mkdirSync(join(root, ".planning", "alphonse", "sandbox"), { recursive: true });
  const run = inRoot(
    root,
    `import { writeFileSync, readFileSync } from "node:fs";
     import { ROOT } from ${src("job/state.ts")};
     import { sbxName, sbxRecordPath } from ${src("job/sbx.ts")};
     writeFileSync(sbxRecordPath("claude"), JSON.stringify({ name: sbxName("claude"), repos: [ROOT] }));
     const args = () => readFileSync(${JSON.stringify(join(bin, "args"))}, "utf8").split("\\n");
     const sent = await (async () => { ${body} })();
     console.log(JSON.stringify(sent.filter((arg, at) => sent[at - 1] === "--env")));
     process.exit(0);`,
    { PATH: `${bin}:${process.env["PATH"] ?? ""}`, ACME_TOKEN: "user-secret", ...shell },
  );
  return answer(run);
}

const PASS_VARIABLES = {
  ALPHONSE_STAGE: "build",
  CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "50",
  CLAUDE_CODE_AUTO_COMPACT_WINDOW: "640000",
};
const PASS = `
  const { runAgent } = await import(${src("tick/run/agent.ts")});
  await runAgent("claude", "hi", { source: "test", stage: "build" });
  return args();`;

test.each([
  { shell: {}, holds: "none of them" },
  { shell: PASS_VARIABLES, holds: "the same values" },
])("a pass's own variables reach the Docker sandbox when the shell holds $holds", ({ shell }) => {
  const sent = inSbxProject(PASS, shell);
  for (const [name, value] of Object.entries(PASS_VARIABLES)) {
    expect(sent).toContain(`${name}=${value}`);
  }
  expect(sent.join("\n")).not.toContain("user-secret");
  expect(sent.join("\n")).not.toContain("PATH=");
});

test("a command that names no variables passes none of the shell's on", () => {
  const sent = inSbxProject(
    `const { sandboxCommand } = await import(${src("job/sandbox.ts")});
     return sandboxCommand("claude", ["claude"], { ...process.env, ACME_ADDED: "1" }).argv;`,
    { ...PASS_VARIABLES, ALPHONSE_HUMAN_KEY: "human-secret" },
  );
  const names = sent.map((pair) => pair.slice(0, pair.indexOf("=")));
  expect(names.toSorted()).toEqual([
    "ACME_ADDED",
    "ALPHONSE_IN_SBX",
    "ALPHONSE_NO_WATCH",
    "ALPHONSE_ROOT",
    "GIT_CEILING_DIRECTORIES",
    "TMPDIR",
  ]);
});

test("the human key is never passed on, even by a caller that names it", () => {
  const sent = inSbxProject(
    `const { sandboxCommand } = await import(${src("job/sandbox.ts")});
     const { withCallerEnv } = await import(${src("job/sbx.ts")});
     return sandboxCommand("claude", ["claude"], withCallerEnv(process.env, { ALPHONSE_HUMAN_KEY: "k" })).argv;`,
    {},
  );
  expect(sent.join("\n")).not.toContain("ALPHONSE_HUMAN_KEY");
});
