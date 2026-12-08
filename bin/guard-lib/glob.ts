const escapeRe = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");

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
    const bare = pattern.endsWith(" *");
    const body = bare ? pattern.slice(0, -2) : pattern;
    return new RegExp(
      `^${body.split("*/").map(star).join("\\S*/")}${bare ? "(?: .*)?" : ""}$`,
      "s",
    );
  });
}

export function pathGlob(pattern: string): RegExp {
  return cached(`p${pattern}`, () => {
    let out = "";
    let i = 0;
    while (i < pattern.length) {
      if (pattern.startsWith("**/", i)) {
        out += "(?:.*/)?";
        i += 3;
      } else if (pattern.startsWith("**", i)) {
        out += ".*";
        i += 2;
      } else if (pattern.charAt(i) === "*") {
        out += "[^/]*";
        i += 1;
      } else {
        out += escapeRe(pattern.charAt(i));
        i += 1;
      }
    }
    return new RegExp(`^${out}$`);
  });
}

export const anyMatch = (
  patterns: string[],
  text: string,
  compile: (pattern: string) => RegExp,
) => patterns.some((pattern) => compile(pattern).test(text));
