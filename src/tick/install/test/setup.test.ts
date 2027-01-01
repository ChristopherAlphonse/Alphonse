import { afterEach, expect, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { makeRoot, removeRoot, tick, writeConfig } from "../../test/fixture.ts";

const REPO = join(import.meta.dir, "..", "..", "..", "..");
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    removeRoot(dir);
  }
});
const newDir = (opts: { harness?: string; git?: boolean } = {}) => {
  const dir = makeRoot(opts);
  dirs.push(dir);
  return dir;
};

// A home folder of its own keeps setup from touching the real ~/.zshenv, ~/.local/bin and skill links.
const setup = (root: string, home: string, args: string[] = [], stage = "") =>
  tick(root, ["setup", ...args], {
    HOME: home,
    SHELL: "/bin/zsh",
    ALPHONSE_STAGE: stage,
    ALPHONSE_OWNER_PID: "1", // an owner with no harness name, so nothing is guessed from the parent processes
  });

const configOf = (root: string) =>
  JSON.parse(readFileSync(join(root, ".planning", "alphonse", "config.json"), "utf8"));

test("setup with a harness writes config.json with the detected checks, installs the policy and says so", () => {
  const root = newDir({ git: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { test: "x", lint: "y" } }));
  const run = setup(root, newDir(), ["claude"]);
  expect(run.code).toBe(0);
  expect(configOf(root)).toEqual({
    harness: "claude",
    checks: { test: "npm test", lint: "npm run lint" },
  });
  expect(run.out).toContain("wrote config.json:");
  expect(run.out).toContain("setup: claude policy ok");
  expect(existsSync(join(root, ".claude", "agents", "alphonse-build.md"))).toBe(true);
});

test("config.json has no checks key when nothing was detected", () => {
  const root = newDir({ git: true });
  expect(setup(root, newDir(), ["opencode"]).code).toBe(0);
  expect(configOf(root)).toEqual({ harness: "opencode" });
});

test("setup with no harness and no config cannot guess one", () => {
  const root = newDir({ git: true });
  const run = setup(root, newDir());
  expect(run.code).toBe(2);
  expect(run.err).toContain("could not tell which harness this is");
  expect(existsSync(join(root, ".planning", "alphonse", "config.json"))).toBe(false);
});

test("setup with an existing config.json reads the harness from it and leaves the file alone", () => {
  const root = newDir({ git: true });
  writeConfig(root, { harness: "kiro", checks: "make test", concurrency: 3 });
  const before = readFileSync(join(root, ".planning", "alphonse", "config.json"), "utf8");
  const run = setup(root, newDir());
  expect(run.code).toBe(0);
  expect(run.out).toContain("setup: kiro policy ok");
  expect(run.out).not.toContain("wrote config.json");
  expect(readFileSync(join(root, ".planning", "alphonse", "config.json"), "utf8")).toBe(before);
  expect(existsSync(join(root, ".kiro", "agents", "alphonse.json"))).toBe(true);
});

test("setup with a harness other than the configured one is refused", () => {
  const root = newDir({ harness: "claude", git: true });
  const run = setup(root, newDir(), ["kiro"]);
  expect(run.code).toBe(2);
  expect(run.err).toContain("config.json says harness 'claude', not 'kiro'");
});

test("setup links the alphonse and browser skills into the agent skill folders that exist", () => {
  const root = newDir({ harness: "claude", git: true });
  const home = newDir();
  mkdirSync(join(home, ".claude", "skills"), { recursive: true });
  const run = setup(root, home);
  expect(readlinkSync(join(home, ".claude", "skills", "alphonse"))).toBe(REPO);
  expect(readlinkSync(join(home, ".claude", "skills", "browser"))).toBe(join(REPO, "browser"));
  expect(run.out).toContain("skills: linked");
  expect(existsSync(join(home, ".kiro"))).toBe(false);
});

test("setup leaves a skill link that points somewhere else, and says so", () => {
  const root = newDir({ harness: "claude", git: true });
  const home = newDir();
  mkdirSync(join(home, ".kiro", "skills"), { recursive: true });
  symlinkSync("/nowhere", join(home, ".kiro", "skills", "browser"));
  const run = setup(root, home);
  expect(readlinkSync(join(home, ".kiro", "skills", "browser"))).toBe("/nowhere");
  expect(run.out).toContain("browser is not this skill's, left alone.");
  expect(lstatSync(join(home, ".kiro", "skills", "alphonse")).isSymbolicLink()).toBe(true);
});

test("setup links alphonse-stop into ~/.local/bin and adds the folder to PATH in ~/.zshenv", () => {
  const root = newDir({ harness: "claude", git: true });
  const home = newDir();
  setup(root, home);
  expect(readlinkSync(join(home, ".local", "bin", "alphonse-stop"))).toBe(
    join(REPO, "bin", "alphonse-stop"),
  );
  expect(readFileSync(join(home, ".zshenv"), "utf8")).toContain("$HOME/.local/bin");
});

test("setup in a stage pass changes nothing, and tells a person who ran it by hand why", () => {
  const root = newDir({ harness: "claude", git: true });
  const home = newDir();
  mkdirSync(join(home, ".kiro", "skills"), { recursive: true });
  const run = setup(root, home, [], "build");
  expect(run.code).toBe(0);
  expect(run.out).toContain("setup: skipped, because ALPHONSE_STAGE=build marks a stage pass");
  expect(run.out).toContain("unset ALPHONSE_STAGE");
  expect(existsSync(join(home, ".kiro", "skills", "alphonse"))).toBe(false);
  expect(existsSync(join(home, ".zshenv"))).toBe(false);
  expect(existsSync(join(root, ".claude"))).toBe(false);
});
