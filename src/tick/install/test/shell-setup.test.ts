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
import { inRoot, makeRoot, removeRoot, src, writeConfig } from "../../test/fixture.ts";

const BIN = join(import.meta.dir, "..", "..", "..", "..", "bin");
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    removeRoot(dir);
  }
});
const newDir = () => {
  const dir = makeRoot();
  dirs.push(dir);
  return dir;
};

const call = (fn: "cmdAlias" | "cmdLinkSkills", home: string, extra: Record<string, string> = {}) =>
  inRoot(home, `import { ${fn} } from ${src("tick/install/shell-setup.ts")}; ${fn}();`, {
    HOME: home,
    SHELL: "/bin/zsh",
    ...extra,
  });
const stopLink = (home: string) => join(home, ".local", "bin", "alphonse-stop");

test("alias links alphonse-stop into ~/.local/bin and says to open a new tab", () => {
  const home = newDir();
  const run = call("cmdAlias", home);
  expect(run.code).toBe(0);
  expect(readlinkSync(stopLink(home))).toBe(join(BIN, "alphonse-stop"));
  expect(run.out).toContain("alias: linked");
  expect(run.out).toContain("Open a new terminal tab");
});

test("alias run again with the link in place prints nothing", () => {
  const home = newDir();
  call("cmdAlias", home);
  const again = call("cmdAlias", home);
  expect(again.code).toBe(0);
  expect(again.out).toBe("");
});

test.each([
  ["a file", (link: string) => writeFileSync(link, "#!/bin/sh\n")],
  ["a link to another checkout", (link: string) => symlinkSync("/elsewhere/alphonse-stop", link)],
])("alias replaces %s at that path with this checkout's alphonse-stop", (_, place) => {
  const home = newDir();
  mkdirSync(join(home, ".local", "bin"), { recursive: true });
  place(stopLink(home));
  const run = call("cmdAlias", home);
  expect(run.code).toBe(0);
  expect(readlinkSync(stopLink(home))).toBe(join(BIN, "alphonse-stop"));
  expect(run.out).toContain("alias: replaced");
});

test("ALPHONSE_NO_SHELL_ALIAS=1 and shell_alias: false in config.json both turn the alias off", () => {
  const env = newDir();
  call("cmdAlias", env, { ALPHONSE_NO_SHELL_ALIAS: "1" });
  expect(existsSync(join(env, ".local"))).toBe(false);
  expect(existsSync(join(env, ".zshenv"))).toBe(false);
  const cfg = newDir();
  writeConfig(cfg, { harness: "claude", shell_alias: false });
  const run = inRoot(
    cfg,
    `import { cmdAlias } from ${src("tick/install/shell-setup.ts")}; cmdAlias();`,
    { HOME: cfg, SHELL: "/bin/zsh" },
  );
  expect(run.code).toBe(0);
  expect(existsSync(join(cfg, ".local"))).toBe(false);
});

test("a zsh user gets PATH set in ~/.zshenv once, with their own lines kept", () => {
  const home = newDir();
  writeFileSync(join(home, ".zshenv"), "export EDITOR=vim");
  call("cmdAlias", home);
  const text = readFileSync(join(home, ".zshenv"), "utf8");
  expect(text.startsWith('export EDITOR=vim\nexport PATH="$HOME/.local/bin')).toBe(true);
  expect(text.endsWith("# added by alphonse tick setup\n")).toBe(true);
  call("cmdAlias", home);
  expect(readFileSync(join(home, ".zshenv"), "utf8")).toBe(text);
});

test("a user of another shell keeps ~/.zshenv untouched", () => {
  const home = newDir();
  call("cmdAlias", home, { SHELL: "/bin/bash" });
  expect(existsSync(join(home, ".zshenv"))).toBe(false);
  expect(existsSync(stopLink(home))).toBe(true);
});

test("link-skills does nothing for an agent folder that does not exist", () => {
  const home = newDir();
  const run = call("cmdLinkSkills", home);
  expect(run.code).toBe(0);
  expect(run.out).toBe("");
  expect(existsSync(join(home, ".claude"))).toBe(false);
});

test("link-skills links both skills into each existing folder, then stays quiet", () => {
  const home = newDir();
  for (const dir of [".claude/skills", ".kiro/skills", ".config/opencode/skills"]) {
    mkdirSync(join(home, dir), { recursive: true });
  }
  const first = call("cmdLinkSkills", home);
  expect(first.out.match(/skills: linked/g)).toHaveLength(6);
  for (const dir of [".claude/skills", ".kiro/skills", ".config/opencode/skills"]) {
    expect(readlinkSync(join(home, dir, "alphonse"))).toBe(join(BIN, ".."));
  }
  expect(call("cmdLinkSkills", home).out).toBe("");
});

test("link-skills keeps a real folder or a foreign link that is already there", () => {
  const home = newDir();
  mkdirSync(join(home, ".claude", "skills", "alphonse"), { recursive: true });
  mkdirSync(join(home, ".kiro", "skills"), { recursive: true });
  symlinkSync("/elsewhere", join(home, ".kiro", "skills", "browser"));
  const run = call("cmdLinkSkills", home);
  expect(run.out).toContain(
    `${join(home, ".claude", "skills", "alphonse")} is not this skill's, left alone.`,
  );
  expect(lstatSync(join(home, ".claude", "skills", "alphonse")).isDirectory()).toBe(true);
  expect(readlinkSync(join(home, ".kiro", "skills", "browser"))).toBe("/elsewhere");
});

test("link-skills moves a link that points at another Alphonse checkout", () => {
  const home = newDir();
  const old = newDir();
  mkdirSync(join(old, "bin"));
  mkdirSync(join(old, "browser"));
  writeFileSync(join(old, "bin", "tick.ts"), "");
  writeFileSync(join(old, "SKILL.md"), "---\nname: alphonse\n---\n");
  mkdirSync(join(home, ".kiro", "skills"), { recursive: true });
  symlinkSync(old, join(home, ".kiro", "skills", "alphonse"));
  symlinkSync(join(old, "browser"), join(home, ".kiro", "skills", "browser"));
  const run = call("cmdLinkSkills", home);
  expect(run.out.match(/skills: moved/g)).toHaveLength(2);
  expect(readlinkSync(join(home, ".kiro", "skills", "alphonse"))).toBe(join(BIN, ".."));
  expect(readlinkSync(join(home, ".kiro", "skills", "browser"))).toBe(join(BIN, "..", "browser"));
  expect(call("cmdLinkSkills", home).out).toBe("");
});
