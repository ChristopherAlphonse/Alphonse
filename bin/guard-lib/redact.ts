import { StringDecoder } from "node:string_decoder";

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

export function redact(text: string): string {
  let out = text;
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
    if (this.inKey) {
      this.inKey = !PEM_END.test(text);
      return "";
    }
    if (PEM_BEGIN.test(text)) {
      this.inKey = !PEM_END.test(text);
      return "[REDACTED:private-key]";
    }
    return redact(text);
  }
}
