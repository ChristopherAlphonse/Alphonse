import { existsSync, readFileSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";
import { isRecord } from "./rules.ts";

const MAX_PENDING = 1_000_000;
// A secret longer than this that straddles the cut can leak; none of the formats below is.
const KEEP_TAIL = 512;

const PEM_BEGIN = /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/;
const PEM_END = /-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/;

const WHOLE: [RegExp, string][] = [
  [/\bAKIA[0-9A-Z]{16}\b|\bASIA[0-9A-Z]{16}\b/g, "aws-key"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b|\bgh[pousr]_[A-Za-z0-9]{30,}\b/g, "github-token"],
  [/\bsk-[A-Za-z0-9_-]{20,}/g, "api-key"],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, "slack-token"],
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, "google-key"],
  [/\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, "jwt"],
  [/\b(?:npm|pypi)_[A-Za-z0-9]{30,}\b/g, "registry-token"],
];

const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const URL_CREDS = /(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/:@]+:[^\s/@]+@/gi;
// The name must end the key (`max_tokens` is not a secret), and only the value is replaced.
const ASSIGNED =
  /(\b[\w.-]*(?:password|passwd|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key|credentials?)["']?\s*[:=]\s*)("[^"\r\n]*"|'[^'\r\n]*'|[^\s,;&"'}\])]+)/gi;

const MAX_CUSTOM = 50;
const MAX_PATTERN_CHARS = 500;
const CUSTOM_KIND = /^[a-z0-9-]{1,32}$/;

// error: the config's `redact` list is unusable. Redaction then masks everything instead of silently skipping the patterns.
// off: the board's Redaction switch is off (`redact_secrets: false`), so nothing is replaced. On is the default.
export type Rules = { custom: [RegExp, string][]; error: string | null; off: boolean };
export const NO_RULES: Rules = { custom: [], error: null, off: false };

function compile(entry: unknown, index: number): [RegExp, string] {
  const record = isRecord(entry) ? entry : {};
  const pattern = typeof entry === "string" ? entry : record["pattern"];
  const kind = typeof entry === "string" ? "custom" : (record["name"] ?? "custom");
  const where = `redact[${index}]`;
  if (typeof pattern !== "string" || !pattern || pattern.length > MAX_PATTERN_CHARS) {
    throw new Error(
      `${where}: a pattern is a non-empty string of at most ${MAX_PATTERN_CHARS} characters`,
    );
  }
  if (typeof kind !== "string" || !CUSTOM_KIND.test(kind)) {
    throw new Error(`${where}: name must be lowercase letters, digits and hyphens`);
  }
  let regex: RegExp;
  try {
    regex = new RegExp(pattern, "g");
  } catch {
    throw new Error(`${where}: ${JSON.stringify(pattern)} is not a valid regular expression`);
  }
  if (regex.test("")) {
    throw new Error(
      `${where}: ${JSON.stringify(pattern)} matches the empty string and would hide everything`,
    );
  }
  regex.lastIndex = 0;
  return [regex, kind];
}

/**
 * The config's `redact` list: strings, or `{ "name": "acme-key", "pattern": "..." }`, each a JavaScript regular
 * expression whose whole match is replaced. No file or no list means no extra patterns.
 */
export function loadRules(configPath: string): Rules {
  if (!existsSync(configPath)) {
    return NO_RULES;
  }
  try {
    const cfg: unknown = JSON.parse(readFileSync(configPath, "utf8"));
    const record = isRecord(cfg) ? cfg : {};
    const off = record["redact_secrets"] === false;
    const list = record["redact"];
    if (list === undefined) {
      return { ...NO_RULES, off };
    }
    if (!Array.isArray(list) || list.length > MAX_CUSTOM) {
      throw new Error(`redact must be a list of at most ${MAX_CUSTOM} patterns`);
    }
    return { custom: list.map(compile), error: null, off };
  } catch (error) {
    return {
      custom: [],
      error: error instanceof Error ? error.message : "unreadable config",
      off: false,
    };
  }
}

export function redact(text: string, rules: Rules = NO_RULES): string {
  if (rules.off) {
    return text;
  }
  if (rules.error) {
    return "[REDACTED: the redact patterns in config.json are invalid]";
  }
  let out = text;
  for (const [pattern, kind] of rules.custom) {
    out = out.replace(pattern, `[REDACTED:${kind}]`);
  }
  for (const [pattern, kind] of WHOLE) {
    out = out.replace(pattern, `[REDACTED:${kind}]`);
  }
  return out
    .replace(BEARER, (_all, scheme: string) => `${scheme} [REDACTED:token]`)
    .replace(URL_CREDS, "$1[REDACTED:credentials]@")
    .replace(ASSIGNED, (_all, key: string, value: string) => {
      const quote = value.startsWith('"') || value.startsWith("'") ? value[0] : "";
      return `${key}${quote}[REDACTED]${quote}`;
    });
}

/**
 * Redacts a stream a line at a time, so a secret split across two chunks is still caught.
 * A private key block spans lines, so it is dropped whole, from its BEGIN line to its END line.
 */
export class LineRedactor {
  private pending = "";
  private inKey = false;
  private readonly decoder = new StringDecoder("utf8");

  private readonly rules: Rules;

  constructor(rules: Rules = NO_RULES) {
    this.rules = rules;
  }

  push(chunk: Buffer | string): string {
    this.pending += typeof chunk === "string" ? chunk : this.decoder.write(chunk);
    const lines = this.pending.split("\n");
    this.pending = lines.pop() ?? "";
    let out = lines.map((line) => `${this.line(line)}\n`).join("");
    if (this.pending.length > MAX_PENDING) {
      const cut = this.pending.length - KEEP_TAIL;
      out += this.line(this.pending.slice(0, cut));
      this.pending = this.pending.slice(cut);
    }
    return out;
  }

  flush(): string {
    const rest = this.pending + this.decoder.end();
    this.pending = "";
    return rest ? this.line(rest) : "";
  }

  private line(text: string): string {
    if (this.rules.off) {
      return text;
    }
    if (this.inKey) {
      this.inKey = !PEM_END.test(text);
      return "";
    }
    if (PEM_BEGIN.test(text)) {
      this.inKey = !PEM_END.test(text);
      return "[REDACTED:private-key]";
    }
    return redact(text, this.rules);
  }
}
