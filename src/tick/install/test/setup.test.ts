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
const setup = (root: string, home: string, args: string[] = []) =>
  tick(root, ["setup", ...args], { HOME: home, SHELL: "/bin/zsh" });

const configOf = (root: string) =>
  JSON.parse(readFileSync(join(root, ".planning", "alphonse", "config.json"), "utf8"));

test("setup with a harness writes config.json with the detected checks, installs the policy and says so", () => {
  const root = newDir({ git: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { test: "x", lint: "y" } }));
  const run = setup(root, newDir(), ["kiro"]);
  expect(run.code).toBe(0);
  expect(configOf(root)).toEqual({
    harness: "kiro",
    checks: { test: "npm test", lint: "npm run lint" },
  });
  expect(run.out).toContain("wrote config.json:");
  expect(run.out).toContain("setup: kiro policy ok");
  expect(existsSync(join(root, ".kiro", "agents", "alphonse-build.json"))).toBe(true);
});

test("config.json has no checks key when nothing was detected", () => {
  const root = newDir({ git: true });
  expect(setup(root, newDir(), ["kiro"]).code).toBe(0);
  expect(configOf(root)).toEqual({ harness: "kiro" });
});

test("setup with no harness and no config writes kiro, the only harness", () => {
  const root = newDir({ git: true });
  const run = setup(root, newDir());
  expect(run.code).toBe(0);
  expect(configOf(root)).toEqual({ harness: "kiro" });
  expect(run.out).toContain("setup: kiro policy ok");
});

test("setup with a removed harness and no config writes nothing and names the harness", () => {
  for (const removed of ["claude", "opencode"]) {
    const root = newDir({ git: true });
    const run = setup(root, newDir(), [removed]);
    expect(run.code).toBe(2);
    expect(run.err).toContain(`unknown harness '${removed}', expected one of kiro`);
    expect(existsSync(join(root, ".planning", "alphonse", "config.json"))).toBe(false);
  }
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

test("setup with a config.json that names a removed harness is refused", () => {
  const root = newDir({ harness: "claude", git: true });
  const run = setup(root, newDir(), ["kiro"]);
  expect(run.code).toBe(2);
  expect(run.err).toContain("harness in config.json is 'claude', expected one of kiro");
});

test("setup links the alphonse and browser skills into the kiro skills folder when it exists", () => {
  const root = newDir({ harness: "kiro", git: true });
  const home = newDir();
  mkdirSync(join(home, ".kiro", "skills"), { recursive: true });
  const run = setup(root, home);
  expect(readlinkSync(join(home, ".kiro", "skills", "alphonse"))).toBe(REPO);
  expect(readlinkSync(join(home, ".kiro", "skills", "browser"))).toBe(join(REPO, "browser"));
  expect(run.out).toContain("skills: linked");
});

test("setup leaves a skill link that points somewhere else, and says so", () => {
  const root = newDir({ harness: "kiro", git: true });
  const home = newDir();
  mkdirSync(join(home, ".kiro", "skills"), { recursive: true });
  symlinkSync("/nowhere", join(home, ".kiro", "skills", "browser"));
  const run = setup(root, home);
  expect(readlinkSync(join(home, ".kiro", "skills", "browser"))).toBe("/nowhere");
  expect(run.out).toContain("browser is not this skill's, left alone.");
  expect(lstatSync(join(home, ".kiro", "skills", "alphonse")).isSymbolicLink()).toBe(true);
});

test("setup links alphonse-stop into ~/.local/bin and adds the folder to PATH in ~/.zshenv", () => {
  const root = newDir({ harness: "kiro", git: true });
  const home = newDir();
  setup(root, home);
  expect(readlinkSync(join(home, ".local", "bin", "alphonse-stop"))).toBe(
    join(REPO, "bin", "alphonse-stop"),
  );
  expect(readFileSync(join(home, ".zshenv"), "utf8")).toContain("$HOME/.local/bin");
});
