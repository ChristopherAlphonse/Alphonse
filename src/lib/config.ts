import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { die, need } from "./errors.ts";

export const DEFAULTS = {
  concurrency: 1,
  max_rounds: 3,
  checks: "" as string | Record<string, string>,
  checks_timeout: 1800,
  test_paths: [] as string[],
  source_paths: [] as string[],
};

export const PROTECTED_FLOOR = [
  ".github/**", ".gitlab/**", ".gitlab-ci.yml", "Jenkinsfile", "CODEOWNERS", "**/CODEOWNERS",
  ".env", "**/.env", "**/.env.*", ".planning/alphonse/**",
  ".husky/**", ".githooks/**", ".pre-commit-config.yaml", ".gitmodules", "**/.gitmodules",
  ".gitattributes", "**/.gitattributes", ".circleci/**", ".buildkite/**", "azure-pipelines.yml",
  ".npmrc", "**/.npmrc",
]; // oxfmt-ignore

export const CHECK_NAME = /^[a-z][a-z0-9_-]{0,23}$/;
export const RESERVED_CHECKS = new Set([
  "gate",
  "tree",
  "reason",
  "status",
  "protected",
  "tests-touched",
  "coverage",
]);

export type Config = typeof DEFAULTS & { protected_paths: string[] } & Record<string, unknown>;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function readConfigFile(path: string): Record<string, unknown> {
  if (!existsSync(path)) {
    return {};
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return die(`${path} is not valid JSON`);
  }
  need(isRecord(raw), `${path} must hold a JSON object`);
  return raw;
}

const isStrings = (v: unknown, nonEmpty = false): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string" && (!nonEmpty || x));

export function loadConfig(stateDir: string): Config {
  const cfg: Record<string, unknown> & Config = {
    ...DEFAULTS,
    protected_paths: [],
    ...readConfigFile(join(stateDir, "config.json")),
  };
  const extra = cfg.protected_paths;
  need(isStrings(extra), "protected_paths must be a list of strings");
  cfg.protected_paths = [...PROTECTED_FLOOR, ...extra.filter((x) => !PROTECTED_FLOOR.includes(x))];
  need(isStrings(cfg.test_paths, true), "test_paths must be a list of path patterns");
  need(isStrings(cfg.source_paths, true), "source_paths must be a list of path patterns");
  return cfg;
}

export function checkCommands(cfg: Pick<Config, "checks">): Record<string, string> {
  const c: unknown = cfg.checks;
  if (typeof c === "string") {
    return c.trim() ? { test: c.trim() } : {};
  }
  const entries =
    c !== null && typeof c === "object" && !Array.isArray(c) ? Object.entries(c) : null;
  const ok =
    entries !== null &&
    entries.every(
      ([k, v]) =>
        CHECK_NAME.test(k) && !RESERVED_CHECKS.has(k) && typeof v === "string" && v.trim(),
    );
  need(
    ok,
    `checks must be a command, or a map of name to command (names: lowercase letters, digits, - or _; not ${[...RESERVED_CHECKS].sort().join(", ")})`,
  );
  return Object.fromEntries(entries.map(([k, v]) => [k, String(v).trim()]));
}
