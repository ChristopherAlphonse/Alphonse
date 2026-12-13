import { existsSync, lstatSync, mkdirSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { readJson } from "../../lib/json.ts";
import { obj } from "../../lib/value.ts";
import { BIN, CONFIG } from "../core/env.ts";
import { out, readText, realLoose } from "./fs-util.ts";

const STOP_SCRIPT = join(BIN, "alphonse-stop");
const ZSHENV_MARK = "# added by alphonse tick setup";
const SKILL_DIRS = [".claude/skills", ".kiro/skills", ".config/opencode/skills"];
const PATH_CANDIDATES = [
  { dir: "$HOME/.cargo/bin", path: (home: string) => join(home, ".cargo", "bin") },
  { dir: "/opt/homebrew/bin", path: () => "/opt/homebrew/bin" },
];

const homeDir = (): string => process.env["HOME"] || Bun.env["HOME"] || "";

function ensureZshenvPath(home: string): void {
  if (!(process.env["SHELL"] ?? "").endsWith("zsh")) {
    return;
  }
  const zshenv = join(home, ".zshenv");
  const text = readText(zshenv) ?? "";
  if (text.includes(ZSHENV_MARK)) {
    return;
  }
  const dirs = [
    "$HOME/.local/bin",
    ...PATH_CANDIDATES.filter(({ path }) => existsSync(path(home))).map(({ dir }) => dir),
  ];
  const newline = !text || text.endsWith("\n") ? "" : "\n";
  writeFileSync(zshenv, `${text}${newline}export PATH="${dirs.join(":")}:$PATH"  ${ZSHENV_MARK}\n`);
  out(`alias: added ${dirs.join(", ")} to PATH in ${zshenv}`);
}

export function cmdAlias(): void {
  if (process.platform === "win32") {
    return;
  }
  const cfg = existsSync(CONFIG) ? obj(readJson(CONFIG)) : {};
  if (process.env["ALPHONSE_NO_SHELL_ALIAS"] === "1" || cfg["shell_alias"] === false) {
    return;
  }
  const home = homeDir();
  ensureZshenvPath(home);
  const link = join(home, ".local", "bin", "alphonse-stop");
  const present = lstatSync(link, { throwIfNoEntry: false });
  if (present?.isSymbolicLink() && realLoose(link) === realLoose(STOP_SCRIPT)) {
    return;
  }
  if (present) {
    out(`alias: skipped, ${link} is not the alphonse's. Stop a board with ${STOP_SCRIPT}.`);
    return;
  }
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(STOP_SCRIPT, link);
  out(`alias: linked ${link}. Open a new terminal tab to use alphonse-stop.`);
}

const isAlphonseCopy = (dir: string): boolean =>
  existsSync(join(dir, "bin", "tick.ts")) &&
  /^name: alphonse$/m.test(readText(join(dir, "SKILL.md")) ?? "");

/**
 * Link this skill and its browser skill into each agent's skills folder that exists.
 * A link to another Alphonse checkout is moved here, so the copy that ran setup is the one agents load.
 * A real folder, or a link to anything else, is the user's: leave it.
 */
export function cmdLinkSkills(): void {
  const home = homeDir();
  const root = resolve(BIN, "..");
  const links = { alphonse: root, browser: join(root, "browser") };
  for (const dir of SKILL_DIRS) {
    const base = join(home, dir);
    if (!existsSync(base)) {
      continue;
    }
    for (const [name, target] of Object.entries(links)) {
      const link = join(base, name);
      const present = lstatSync(link, { throwIfNoEntry: false });
      if (present) {
        const current = realLoose(link);
        if (current === realLoose(target)) {
          continue;
        }
        const copy = name === "alphonse" ? current : dirname(current);
        if (!present.isSymbolicLink() || !isAlphonseCopy(copy)) {
          out(`skills: ${link} is not this skill's, left alone.`);
          continue;
        }
        unlinkSync(link);
        symlinkSync(target, link);
        out(`skills: moved ${link} from ${current} to ${target}`);
        continue;
      }
      symlinkSync(target, link);
      out(`skills: linked ${link}`);
    }
  }
}
