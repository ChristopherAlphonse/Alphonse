import { type Job, baseOf, pathMatches } from "../state.ts";
import { gitFiles } from "../repo/repo.ts";
import { readFresh, splitChanged } from "./diff-text.ts";

type Tool = { settings: string[]; aNewFile: "is ordinary work" | "can loosen it" };

const TOOLS: Tool[] = [
  { settings: ["**/tsconfig*.json", "**/jsconfig*.json"], aNewFile: "is ordinary work" },
  ...[
    ["**/.eslintrc*", "**/eslint.config.*", "**/.eslintignore", "**/eslint-suppressions.json"],
    ["**/.oxlintrc*", "**/oxlint.config.*"],
    ["**/biome.json", "**/biome.jsonc", "**/.biome.json", "**/.biome.jsonc"],
    ["**/.prettierrc*", "**/prettier.config.*", "**/.prettierignore"],
    ["**/.oxfmtrc*", "**/.oxfmtignore"],
    ["**/.stylelintrc*", "**/stylelint.config.*", "**/.stylelintignore"],
    ["**/.markdownlint*"],
    ["**/ruff.toml", "**/.ruff.toml"],
    ["**/.flake8"],
    ["**/.pylintrc", "**/pylintrc"],
    ["**/mypy.ini", "**/.mypy.ini"],
    ["**/pyrightconfig.json"],
    ["**/.golangci.*"],
    ["**/clippy.toml", "**/.clippy.toml"],
    ["**/rustfmt.toml", "**/.rustfmt.toml"],
    ["**/.rubocop*.yml"],
    ["**/phpstan*.neon*"],
    ["**/.swiftlint.yml"],
    ["**/.shellcheckrc"],
  ].map((settings): Tool => ({ settings, aNewFile: "can loosen it" })),
];

/**
 * The changed files that hold a lint, format or type checker's settings. A file the base already has
 * always counts. A new one counts when the base already has settings for the same tool, so it may
 * override them; a new `tsconfig` does not, because each new package brings its own.
 */
export function changedCheckConfigs(changed: string[], inBase: string[]): string[] {
  const existing = new Set(inBase);
  return TOOLS.flatMap(({ settings, aNewFile }) => {
    const isSettings = (path: string): boolean => pathMatches(path, settings);
    const hits = changed.filter(isSettings);
    const newOnesCount = aNewFile === "can loosen it" && hits.length > 0 && inBase.some(isSettings);
    return hits.filter((path) => existing.has(path) || newOnesCount);
  });
}

/** {@link changedCheckConfigs} for a job's worktree. A new file left empty sets nothing, so it is skipped. */
export function checkConfigChanges(job: Job, cwd: string): string[] {
  const base = baseOf(job);
  const allSettings = TOOLS.flatMap(({ settings }) => settings);
  const { tracked, fresh } = splitChanged(cwd, base, (path) => pathMatches(path, allSettings));
  const written = Object.entries(readFresh(cwd, fresh))
    .filter(([, text]) => text.trim())
    .map(([path]) => path);
  const changed = [...tracked, ...written];
  return changed.length
    ? changedCheckConfigs(
        changed,
        gitFiles(["ls-tree", "-r", "--full-tree", "--name-only", "-z", base], cwd),
      )
    : [];
}
