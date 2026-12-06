import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { need } from "./errors.ts";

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

const isStrings = (v: unknown, nonEmpty = false): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string" && (!nonEmpty || x));

/** `<state>/config.json` over the defaults. Protected paths always start with the built-in floor. */
export function loadConfig(stateDir: string): Config {
  const p = join(stateDir, "config.json");
  const cfg: Record<string, unknown> & Config = {
    ...DEFAULTS,
    protected_paths: [],
    ...(existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : {}),
  };
  const extra = cfg.protected_paths;
  need(isStrings(extra), "protected_paths must be a list of strings");
  cfg.protected_paths = [...PROTECTED_FLOOR, ...extra.filter((x) => !PROTECTED_FLOOR.includes(x))];
  need(isStrings(cfg.test_paths, true), "test_paths must be a list of path patterns");
  need(isStrings(cfg.source_paths, true), "source_paths must be a list of path patterns");
  return cfg;
}

/** The gate's named checks. `checks` is one command (named test) or a map such as {"test": ..., "lint": ...}. */
export function checkCommands(cfg: Pick<Config, "checks">): Record<string, string> {
  const c: unknown = cfg.checks;
  if (typeof c === "string") return c.trim() ? { test: c.trim() } : {};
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
