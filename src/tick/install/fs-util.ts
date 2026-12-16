import { readFileSync, realpathSync } from "node:fs";
import { dirname, join, sep } from "node:path";

export const out = (line: string) => process.stdout.write(`${line}\n`);

export const readText = (path: string): string | null => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
};

export const realpathOfExistingPrefix = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return join(
      realpathOfExistingPrefix(dirname(path)),
      path.slice(dirname(path).length + sep.length),
    );
  }
};
