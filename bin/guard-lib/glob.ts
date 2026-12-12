const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");

const BARE_SUFFIX = " *";
const RECURSIVE_DIR = "**/";
const DOUBLE_STAR = "**";

const compiled = new Map<string, RegExp>();
const cached = (key: string, make: () => RegExp) => {
  const hit = compiled.get(key);
  if (hit) {
    return hit;
  }
  const made = make();
  compiled.set(key, made);
  return made;
};

/** A whole-text match, as the harnesses read it. A star followed by a slash stands for one word ending in a slash. */
export function shellGlob(pattern: string): RegExp {
  return cached(`s${pattern}`, () => {
    const star = (text: string) =>
      Array.from(text)
        .map((char) => (char === "*" ? ".*" : escapeRe(char)))
        .join("");
    const bare = pattern.endsWith(BARE_SUFFIX);
    const body = bare ? pattern.slice(0, -BARE_SUFFIX.length) : pattern;
    return new RegExp(
      `^${body.split("*/").map(star).join("\\S*/")}${bare ? "(?: .*)?" : ""}$`,
      "s",
    );
  });
}

export function pathGlob(pattern: string): RegExp {
  return cached(`p${pattern}`, () => {
    let out = "";
    let index = 0;
    while (index < pattern.length) {
      if (pattern.startsWith(RECURSIVE_DIR, index)) {
        out += "(?:.*/)?";
        index += RECURSIVE_DIR.length;
      } else if (pattern.startsWith(DOUBLE_STAR, index)) {
        out += ".*";
        index += DOUBLE_STAR.length;
      } else if (pattern.charAt(index) === "*") {
        out += "[^/]*";
        index += 1;
      } else {
        out += escapeRe(pattern.charAt(index));
        index += 1;
      }
    }
    return new RegExp(`^${out}$`);
  });
}

export const anyMatch = (patterns: string[], text: string, compile: (pattern: string) => RegExp) =>
  patterns.some((pattern) => compile(pattern).test(text));
