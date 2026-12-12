import { expect, test } from "bun:test";
import { prepend } from "../changelog.ts";

test("prepend puts the new version above existing history", () => {
  const out = prepend("# Changelog\n\n## 1.0.0\n\n- first\n", "1.1.0", ["feat: a", "fix: b"]);
  expect(out).toBe("# Changelog\n\n## 1.1.0\n\n- feat: a\n- fix: b\n\n## 1.0.0\n\n- first\n");
});

test("prepend creates the heading when the file is empty", () => {
  expect(prepend("", "1.0.0", ["feat: a"])).toBe("# Changelog\n\n## 1.0.0\n\n- feat: a\n");
});

test("prepend drops release commits and falls back to a maintenance line", () => {
  expect(prepend("", "1.0.1", ["chore: release 1.0.0", "chore(core): release 1.0.0"])).toBe(
    "# Changelog\n\n## 1.0.1\n\n- Maintenance release.\n",
  );
  expect(prepend("", "1.0.1", ["chore: tidy", "chore: release 1.0.0"])).toContain(
    "- chore: tidy\n",
  );
});
