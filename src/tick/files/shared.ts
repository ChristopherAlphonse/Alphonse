import { readFileSync } from "node:fs";

export type Files = Record<string, string>;
export const read = (path: string): string => readFileSync(path, "utf8");
