import { TEST_PATHS, pathMatches } from "../state.ts";
import { sourceOf } from "./audit-entries.ts";

/** A line whose shape is often dangerous. It is a question for an agent, never a finding by itself. */
export type Spot = { path: string; line: number; why: string };

const SCANNED =
  /\.([cm]?[jt]sx?|vue|svelte|astro|py|rb|php|go|java|kt|cs|rs|sh|bash|ya?ml|html?|erb|ejs|hbs)$|(^|\/)Dockerfile$/i;
const GENERATED_LINE_CHARS = 2000;

const SPOTS: [RegExp, string][] = [
  [
    /(?<![.\w])(exec|execSync|execFile|spawn|spawnSync)\(|\bos\.(system|popen)\(|\bsubprocess\.|\bshell\s*[:=]\s*true\b/gi,
    "runs a command",
  ],
  [/(?<![.\w])eval\(|\bnew Function\(|\bvm\.(run|compile)\w*\(/g, "runs code from a string"],
  [
    /dangerouslySetInnerHTML|\.(inner|outer)HTML\s*=|insertAdjacentHTML\(|\bv-html\b|\{@html\b|\bmark_safe\(|\bhtml_safe\b/g,
    "writes raw HTML",
  ],
  [/["'`]text\/html/g, "builds an HTML response"],
  [
    /(`[^`]*|f["'][^"']*)\b(select|insert into|update|delete from|order by)\b[^`"']*(\$\{|\{\w)/gi,
    "builds a query from a string",
  ],
  [
    /\b\w*(raw|unsafe)\w*`|\.(raw|\$queryRawUnsafe|\$executeRawUnsafe|unsafe)\(/gi,
    "uses a raw query or template",
  ],
  [
    /createHash\(\s*["'](md5|sha1)["']|\bhashlib\.(md5|sha1)\(|\b(MD5|SHA1)\.Create\(/gi,
    "uses a weak hash",
  ],
  [/\bMath\.random\(|\brandom\.(random|randint|choice)\(/g, "uses a predictable random value"],
  [
    /\bcreate(C|Dec)ipheriv\(|\bcrypto\.subtle\.encrypt\(|\bAES\.new\(|\bCipher\.getInstance\(/g,
    "encrypts or decrypts",
  ],
  [
    /rejectUnauthorized\s*:\s*false|\bverify\s*=\s*False\b|InsecureSkipVerify\s*:\s*true|NODE_TLS_REJECT_UNAUTHORIZED/g,
    "turns off certificate checks",
  ],
  [/\bjwt\.decode\(|\bdecodeJwt\(|\bjwt_decode\(/g, "reads a token that may not be verified"],
  [
    /\bpickle\.loads?\(|\byaml\.load\(|\bunserialize\(|\bBinaryFormatter\b|\bObjectInputStream\b|\bMarshal\.load\(/g,
    "deserializes data",
  ],
  [/access-control-allow-origin/gi, "sets a CORS origin"],
  [
    /\bcatch\s*(\([^)]*\))?\s*\{[^}]{0,300}?\breturn\s+(true|next\(\))/g,
    "allows the action when it fails",
  ],
  [/\.catch\(\s*(async\s*)?\(?\w*\)?\s*=>/g, "replaces an error with a value"],
  [/\bcurl\b[^\n|]*\|\s*(sudo\s+)?(ba|z)?sh\b/g, "runs a downloaded script"],
  [/\bpull_request_target\b/g, "runs CI with secrets on outside code"],
  [/\bx-forwarded-(for|host)\b/gi, "trusts a proxy header"],
  [
    /\b\w*(password|passwd|secret|api_?key|token)["']?\s*[:=]\s*["']?[A-Za-z0-9_\-/+]{4,}["']?\s*$/gim,
    "may hold a fixed credential",
  ],
];

/**
 * Finds the lines an audit must account for whatever an agent thinks of them. Each needs a ruling
 * from the trace stage. Tests and generated files are left out.
 */
export function detectSpots(files: string[], tree: string): Spot[] {
  return files
    .filter((path) => SCANNED.test(path) && !pathMatches(path, TEST_PATHS))
    .flatMap((path) => {
      const source = sourceOf(tree, path);
      if (source.split("\n").some((line) => line.length > GENERATED_LINE_CHARS)) {
        return [];
      }
      const byLine = new Map<number, Spot>();
      for (const [pattern, why] of SPOTS) {
        for (const match of source.matchAll(pattern)) {
          const line = source.slice(0, match.index).split("\n").length;
          byLine.set(line, byLine.get(line) ?? { path, line, why });
        }
      }
      return [...byLine.values()].toSorted((one, other) => one.line - other.line);
    });
}
