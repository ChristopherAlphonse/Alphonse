const HEADER_MAX_LENGTH = 100;
const ERROR = 2;

export default {
  extends: ["@commitlint/config-conventional"],
  rules: {
    "type-enum": [
      ERROR,
      "always",
      [
        "feat",
        "fix",
        "docs",
        "style",
        "refactor",
        "perf",
        "test",
        "chore",
        "ci",
        "build",
        "revert",
      ],
    ],
    "subject-case": [ERROR, "never", ["sentence-case", "start-case", "pascal-case", "upper-case"]],
    "header-max-length": [ERROR, "always", HEADER_MAX_LENGTH],
  },
};
