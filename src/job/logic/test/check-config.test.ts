import { expect, test } from "bun:test";
import { changedCheckConfigs } from "../check-config.ts";

test("a changed lint, format or type config is caught in every stack and folder", () => {
  const configs = [
    "tsconfig.json",
    "packages/api/tsconfig.build.json",
    ".eslintrc.cjs",
    "eslint.config.base.mjs",
    ".eslintignore",
    ".oxlintrc.json",
    "biome.jsonc",
    ".prettierrc",
    ".prettierignore",
    "ruff.toml",
    "mypy.ini",
    ".golangci.yml",
    ".rubocop_todo.yml",
  ];
  expect(changedCheckConfigs(configs, configs).sort()).toEqual([...configs].sort());
});

test("a new config counts only when the project already sets that tool up", () => {
  expect(changedCheckConfigs(["src/.eslintrc.json"], ["eslint.config.js"])).toEqual([
    "src/.eslintrc.json",
  ]);
  expect(changedCheckConfigs(["eslint.config.js"], [".prettierrc"])).toEqual([]);
  expect(changedCheckConfigs(["packages/new/tsconfig.json"], ["tsconfig.json"])).toEqual([]);
});

test("other files, build and test configs included, are not check settings", () => {
  const others = ["package.json", "vite.config.ts", "vitest.config.ts", "src/eslint.ts", "a.json"];
  expect(changedCheckConfigs(others, others)).toEqual([]);
});
