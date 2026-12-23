import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { die, need } from "./errors.ts";

const SECONDS_PER_MINUTE = 60;
export const CHECKS_TIMEOUT_MINUTES = 30;
export const DEFAULT_MAX_ROUNDS = 6;
const CHECK_NAME_MAX_LENGTH = 24;
const DEFAULT_CHECK_NAME = "test";
export const CONFIG_FILE = "config.json";
export const DEFAULT_CONCURRENCY = 3;

const DEFAULTS = {
  concurrency: DEFAULT_CONCURRENCY,
  max_rounds: DEFAULT_MAX_ROUNDS,
  checks: "" as string | Record<string, string>,
  checks_timeout: CHECKS_TIMEOUT_MINUTES * SECONDS_PER_MINUTE,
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

const CHECK_NAME = new RegExp(`^[a-z][a-z0-9_-]{0,${CHECK_NAME_MAX_LENGTH - 1}}$`);
const RESERVED_CHECKS = new Set([
  "gate",
  "tree",
  "reason",
  "status",
  "protected",
  "tests-touched",
  "tests-kept",
  "checks-kept",
  "coverage",
]);

export type Config = typeof DEFAULTS & { protected_paths: string[] } & Record<string, unknown>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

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

const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

const isPatternList = (value: unknown): value is string[] =>
  isStrings(value) && value.every((pattern) => pattern !== "");

export function loadConfig(stateDir: string): Config {
  const cfg: Record<string, unknown> & Config = {
    ...DEFAULTS,
    protected_paths: [],
    ...readConfigFile(join(stateDir, CONFIG_FILE)),
  };
  const extra = cfg.protected_paths;
  need(isStrings(extra), "protected_paths must be a list of strings");
  cfg.protected_paths = [
    ...PROTECTED_FLOOR,
    ...extra.filter((path) => !PROTECTED_FLOOR.includes(path)),
  ];
  need(isPatternList(cfg.test_paths), "test_paths must be a list of path patterns");
  need(isPatternList(cfg.source_paths), "source_paths must be a list of path patterns");
  return cfg;
}

export function checkCommands(cfg: Pick<Config, "checks">): Record<string, string> {
  const checks: unknown = cfg.checks;
  if (typeof checks === "string") {
    return checks.trim() ? { [DEFAULT_CHECK_NAME]: checks.trim() } : {};
  }
  const entries = isRecord(checks) ? Object.entries(checks) : null;
  const ok =
    entries !== null &&
    entries.every(
      ([name, command]) =>
        CHECK_NAME.test(name) &&
        !RESERVED_CHECKS.has(name) &&
        typeof command === "string" &&
        command.trim(),
    );
  need(
    ok,
    `checks must be a command, or a map of name to command (names: lowercase letters, digits, - or _; not ${[...RESERVED_CHECKS].sort().join(", ")})`,
  );
  return Object.fromEntries(entries.map(([name, command]) => [name, String(command).trim()]));
}
