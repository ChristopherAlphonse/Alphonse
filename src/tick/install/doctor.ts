import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  SANDBOX_INSTALL,
  SANDBOX_PROGRAM,
  type SandboxSettings,
  sandboxCommand,
  sandboxSettings,
  sandboxTmp,
} from "../../job/sandbox.ts";
import { EXIT } from "../../lib/errors.ts";
import { SBX_INSTALL, SBX_PROGRAM, sbxRecordPath } from "../../job/sbx.ts";
import { planFor, realSbx, sbxProblems } from "./sandbox.ts";
import { type Harness, ROOT, die } from "../core/env.ts";
import { policyGaps } from "../core/gaps.ts";
import { out } from "./fs-util.ts";
import { type KiroMemoryMode, configuredKiroMemory, currentKiroMemory } from "./kiro-memory.ts";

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
const DEFAULT_MEMORY: KiroMemoryMode = "disabled";

export const realProbe: Probe = {
  which: (program) => Bun.which(program),
  run: (program, args) => {
    const done = Bun.spawnSync([program, ...args], {
      stdout: "pipe",
      stderr: "pipe",
    });
    return {
      code: done.exitCode ?? EXIT.fail,
      out: `${done.stdout.toString()}${done.stderr.toString()}`.trim(),
    };
  },
};

function kiroFindings(probe: Probe, wantedMemory: KiroMemoryMode): Finding[] {
  const help = probe.run("kiro-cli", ["chat", "--help"]);
  const login = probe.run("kiro-cli", ["whoami"]);
  const memoryMode = currentKiroMemory(probe);
  const isMemoryRight = memoryMode === wantedMemory;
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
      ok: isMemoryRight,
      detail: `memory.mode=${memoryMode}, wanted ${wantedMemory}; a user-level setting, Kiro refuses it per project`,
      fix: `run \`tick install kiro\` after setting "kiro_memory" in config.json, or \`kiro-cli settings memory.mode ${wantedMemory}\``,
    },
  ];
}

const LINUX_SANDBOX_TOOLS = ["bwrap", "socat", "rg"];
const SANDBOX_CHECK_FILE = "alphonse-sandbox-check";

/** What `tick doctor` learned about the agent sandbox, gathered by {@link checkSandbox}. */
export interface SandboxState {
  enabled: boolean;
  missing: string[];
  started: boolean;
  blocked: boolean;
  /** What a Docker sandbox lets through that it must not, or why it could not be checked. */
  sbx?: string[];
}

const SANDBOX_OFF: SandboxState = { enabled: false, missing: [], started: false, blocked: false };

function checkSbx(harness: Harness, probe: Probe, settings: SandboxSettings): SandboxState {
  if (probe.which(SBX_PROGRAM) === null) {
    return { ...SANDBOX_OFF, enabled: true, sbx: [`${SBX_PROGRAM} is not on PATH`] };
  }
  const plan = planFor(settings);
  const profiles = [harness, "checks"] as const;
  const sbx = profiles.flatMap((profile) =>
    existsSync(sbxRecordPath(profile))
      ? sbxProblems(profile, plan, realSbx)
      : [`there is no Docker sandbox for ${profile}`],
  );
  return { ...SANDBOX_OFF, enabled: true, sbx };
}

/**
 * Checks a Docker sandbox from the inside when `sandbox.runner` is `sbx`. Otherwise looks for `srt` and, on Linux, the tools it needs, then runs one real sandboxed command that
 * writes the pass's own temp folder, which must work, and the project checkout, which must not.
 */
export function checkSandbox(
  harness: Harness,
  probe: Probe,
  settings: SandboxSettings = sandboxSettings(),
): SandboxState {
  if (!settings.enabled) {
    return SANDBOX_OFF;
  }
  if (settings.runner === SBX_PROGRAM) {
    return checkSbx(harness, probe, settings);
  }
  const needed = [SANDBOX_PROGRAM, ...(process.platform === "linux" ? LINUX_SANDBOX_TOOLS : [])];
  const missing = needed.filter((program) => probe.which(program) === null);
  if (missing.length) {
    return { ...SANDBOX_OFF, enabled: true, missing };
  }
  mkdirSync(sandboxTmp(harness), { recursive: true });
  const allowed = join(sandboxTmp(harness), SANDBOX_CHECK_FILE);
  const denied = join(ROOT, SANDBOX_CHECK_FILE);
  const script = 'echo x > "$1"; echo x > "$2"';
  const { argv } = sandboxCommand(harness, ["sh", "-c", script, "sh", allowed, denied], {});
  const [program = "", ...args] = argv;
  probe.run(program, args);
  const state = {
    ...SANDBOX_OFF,
    enabled: true,
    started: existsSync(allowed),
    blocked: !existsSync(denied),
  };
  rmSync(allowed, { force: true });
  rmSync(denied, { force: true });
  return state;
}

function sandboxFinding(state: SandboxState): Finding {
  const name = "agent sandbox";
  if (!state.enabled) {
    return {
      name,
      ok: true,
      detail: "off: sandbox.enabled is false, so agents run with your own permissions",
      fix: "",
    };
  }
  if (state.sbx) {
    return {
      name,
      ok: state.sbx.length === 0,
      detail:
        state.sbx.join("; ") || "the Docker sandboxes cannot write the checkout or see your home",
      fix: `run \`tick sandbox\`; to install Docker Sandboxes: ${SBX_INSTALL}`,
    };
  }
  if (state.missing.length) {
    return {
      name,
      ok: false,
      detail: `missing ${state.missing.join(", ")}`,
      fix: `${SANDBOX_INSTALL}; on Linux also install bubblewrap, socat and ripgrep`,
    };
  }
  if (!state.started) {
    return {
      name,
      ok: false,
      detail: "a sandboxed command could not write its own temp folder, so passes would fail",
      fix: 'run `srt --debug -- true` to see why the sandbox does not start on this machine; on Ubuntu, see "Ubuntu blocks the sandbox" in docs/sandbox.md',
    };
  }
  return {
    name,
    ok: state.blocked,
    detail: state.blocked
      ? "a sandboxed write to the checkout was refused"
      : "a sandboxed command wrote the checkout, so the sandbox does not hold here",
    fix: "run `srt --debug -- true` to see why the sandbox does not hold on this machine",
  };
}

export function diagnose(
  harness: Harness,
  probe: Probe,
  gaps: string[],
  wantedMemory: KiroMemoryMode = DEFAULT_MEMORY,
  sandbox: SandboxState = SANDBOX_OFF,
): Finding[] {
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
    sandboxFinding(sandbox),
  ];
  return path && harness === "kiro" ? [...base, ...kiroFindings(probe, wantedMemory)] : base;
}

export function cmdDoctor(harness: Harness, probe: Probe = realProbe): void {
  const findings = diagnose(
    harness,
    probe,
    policyGaps(harness),
    configuredKiroMemory() ?? DEFAULT_MEMORY,
    checkSandbox(harness, probe),
  );
  for (const { name, ok, detail, fix } of findings) {
    out(ok ? `ok    ${name}: ${detail}` : `FAIL  ${name}: ${detail}\n      fix: ${fix}`);
  }
  const failed = findings.filter((finding) => !finding.ok);
  if (failed.length) {
    die(`${harness}: ${failed.length} check(s) failed`);
  }
}
