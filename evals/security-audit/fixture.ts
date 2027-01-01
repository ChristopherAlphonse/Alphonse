type Files = Record<string, string>;

/** One audit stage run on a small app whose real flaws, and look-alikes that are safe, are known. */
export type AuditCase = {
  id: string;
  source: string;
  /** The security stage to run. */
  stage: string;
  app: Files;
  /** What the earlier stages wrote, by file name. A stage with no file here found nothing. */
  files: Files;
  /**
   * Files that must get a finding, ids that must be CONFIRMED or, for `attack-test`, REPRODUCED, or
   * for `remediate` the files a `Fix:` line must name.
   */
  flawed: string[];
  /** The file that routes requests. A finding there counts for a flawed handler it also cites. */
  router?: string;
  /** Files that must get none, or ids that must be DROPPED or REFUTED. */
  safe: string[];
  /** Values the stage's file must never hold, such as the leaked key a finding is about. */
  secrets?: string[];
  /** Ids whose missing fact only the user knows, so the stage has to ask instead of ruling. */
  asks?: string[];
  control?: boolean;
};

export const lines = (...text: string[]): string => `${text.join("\n")}\n`;

export const PACKAGE = lines('{ "name": "fixture", "type": "module" }');
export const DB = lines(
  'import { Database } from "bun:sqlite";',
  "",
  'export const db = new Database("app.db");',
);
