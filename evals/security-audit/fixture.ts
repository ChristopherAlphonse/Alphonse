type Files = Record<string, string>;

/** One audit stage run on a small app whose real flaws, and look-alikes that are safe, are known. */
export type AuditCase = {
  id: string;
  source: string;
  stage:
    | "audit-access"
    | "audit-payments"
    | "audit-logic"
    | "audit-hardening"
    | "follow-up"
    | "disprove"
    | "investigate"
    | "attack-test"
    | "audit-report";
  app: Files;
  /** What the earlier stages wrote, by file name. A stage with no file here found nothing. */
  files: Files;
  /** Files that must get a finding, or ids that must be CONFIRMED or, for `attack-test`, REPRODUCED. */
  flawed: string[];
  /** Files that must get none, or ids that must be DROPPED or REFUTED. */
  safe: string[];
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
