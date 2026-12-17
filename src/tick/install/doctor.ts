import { type Harness, die } from "../core/env.ts";
import { policyGaps } from "../core/gaps.ts";
import { out } from "./fs-util.ts";

export interface Probe {
  which: (program: string) => string | null;
  run: (program: string, args: string[]) => { code: number; out: string };
}

export interface Finding {
  name: string;
  ok: boolean;
  detail: string;
  fix: string;
}

const PROGRAM: Record<Harness, string> = {
  claude: "claude",
  opencode: "opencode",
  kiro: "kiro-cli",
};
const KIRO_MEMORY_OFF = "disabled";

export const realProbe: Probe = {
  which: (program) => Bun.which(program),
  run: (program, args) => {
    const done = Bun.spawnSync([program, ...args], {
      stdout: "pipe",
      stderr: "pipe",
    });
    return {
      code: done.exitCode,
      out: `${done.stdout.toString()}${done.stderr.toString()}`.trim(),
    };
  },
};

function kiroFindings(probe: Probe): Finding[] {
  const help = probe.run("kiro-cli", ["chat", "--help"]);
  const login = probe.run("kiro-cli", ["whoami"]);
  const memory = probe.run("kiro-cli", ["settings", "memory.mode"]);
  const memoryMode =
    memory.code === 0
      ? memory.out
          .replace(/\s*\(.*$/, "")
          .replace(/^.*=\s*/, "")
          .replaceAll('"', "")
      : "";
  const isMemoryOff = memory.code !== 0 || memoryMode === KIRO_MEMORY_OFF;
  return [
    {
      name: "kiro --v3 flag",
      ok: help.code === 0 && help.out.includes("--v3"),
      detail: "stage passes run `kiro-cli chat --v3`",
      fix: "update kiro-cli: it no longer offers --v3, so tick passes would fail",
    },
    {
      name: "kiro login",
      ok: login.code === 0,
      detail: login.code === 0 ? (login.out.split("\n")[0] ?? "") : "not signed in",
      fix: "run `kiro-cli login`",
    },
    {
      name: "kiro memory",
      ok: isMemoryOff,
      detail: `memory.mode=${memoryMode || "unset (default: off)"}; a user-level setting, Kiro refuses it per project`,
      fix: `run \`kiro-cli settings memory.mode ${KIRO_MEMORY_OFF}\` so a pass depends on files, not hidden memory`,
    },
  ];
}

export function diagnose(harness: Harness, probe: Probe, gaps: string[]): Finding[] {
  const program = PROGRAM[harness];
  const path = probe.which(program);
  const version = path ? probe.run(program, ["--version"]) : null;
  const base: Finding[] = [
    {
      name: `${program} on PATH`,
      ok: path !== null,
      detail: version?.out || path || "not found",
      fix: `install ${program}`,
    },
    {
      name: "policy files",
      ok: gaps.length === 0,
      detail: gaps.length
        ? `${gaps.length} file(s) differ, first: ${gaps[0]}`
        : "match `tick print`",
      fix: `run \`tick install ${harness}\``,
    },
  ];
  return path && harness === "kiro" ? [...base, ...kiroFindings(probe)] : base;
}

export function cmdDoctor(harness: Harness, probe: Probe = realProbe): void {
  const findings = diagnose(harness, probe, policyGaps(harness));
  for (const { name, ok, detail, fix } of findings) {
    out(ok ? `ok    ${name}: ${detail}` : `FAIL  ${name}: ${detail}\n      fix: ${fix}`);
  }
  const failed = findings.filter((finding) => !finding.ok);
  if (failed.length) {
    die(`${harness}: ${failed.length} check(s) failed`);
  }
}
