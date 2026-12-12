import { expect, test } from "bun:test";
import { assertTagsReachable, bumpFor, nextVersion } from "../next-version.ts";

const feat = { subject: "feat: add" };
const fix = { subject: "fix(core): repair" };

test("bumpFor picks the highest bump among conventional commits", () => {
  expect(bumpFor([])).toBeNull();
  expect(bumpFor([{ subject: "docs: words" }, { subject: "chore: tidy" }])).toBeNull();
  expect(bumpFor([fix])).toBe("patch");
  expect(bumpFor([fix, feat, fix])).toBe("minor");
  expect(bumpFor([feat, fix])).toBe("minor");
});

test("bumpFor treats refactor, perf and revert as patch", () => {
  for (const type of ["refactor", "perf", "revert"]) {
    expect(bumpFor([{ subject: `${type}: x` }])).toBe("patch");
  }
});

test("bumpFor reports major for a bang or a BREAKING CHANGE footer, even after a feat", () => {
  expect(bumpFor([{ subject: "feat!: drop api" }])).toBe("major");
  expect(bumpFor([{ subject: "fix(api)!: rename" }])).toBe("major");
  expect(bumpFor([feat, { subject: "fix: x", body: "details\nBREAKING CHANGE: gone" }])).toBe(
    "major",
  );
  expect(bumpFor([{ subject: "fix: x", body: "BREAKING-CHANGE: gone" }])).toBe("major");
  expect(bumpFor([{ subject: "fix: x", body: "mentions BREAKING CHANGE: mid-line" }])).toBe(
    "patch",
  );
});

test("bumpFor ignores subjects that are not conventional", () => {
  expect(bumpFor([{ subject: "Merge branch main" }, { subject: "feat add" }])).toBeNull();
});

test("nextVersion bumps the matching part and resets the lower ones", () => {
  expect(nextVersion("1.2.3", [fix])).toBe("1.2.4");
  expect(nextVersion("1.2.3", [feat])).toBe("1.3.0");
  expect(nextVersion("1.2.3", [{ subject: "feat!: x" }])).toBe("2.0.0");
  expect(nextVersion("v1.2.3", [fix])).toBe("1.2.4");
});

test("nextVersion returns null when no commit warrants a release", () => {
  expect(nextVersion("1.2.3", [{ subject: "docs: x" }])).toBeNull();
  expect(nextVersion("1.2.3", [])).toBeNull();
});

test("nextVersion starts at 1.0.0 only when untagged and a release-worthy commit exists", () => {
  expect(nextVersion("", [fix])).toBe("1.0.0");
  expect(nextVersion("", [{ subject: "docs: x" }])).toBeNull();
  expect(nextVersion("", [])).toBeNull();
});

test("assertTagsReachable throws only when tags exist but none is reachable", () => {
  expect(() => assertTagsReachable("v1.0.0", ["v1.0.0"])).not.toThrow();
  expect(() => assertTagsReachable("", [])).not.toThrow();
  expect(() => assertTagsReachable("", ["v1", "v2", "v3", "v4"])).toThrow("v1, v2, v3...");
});
