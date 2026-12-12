import { readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";

export const out = (line: string) => process.stdout.write(`${line}\n`);

export const readText = (path: string): string | null => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
};

/** realpath for a path whose tail may not exist yet. */
export const realLoose = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return join(realLoose(dirname(path)), path.slice(dirname(path).length + 1));
  }
};
