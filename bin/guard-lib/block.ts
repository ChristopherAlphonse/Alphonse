import { appendFileSync, mkdirSync, writeSync } from "node:fs";
import { join } from "node:path";
import { loadRules, redact } from "./redact.ts";

const PRIVATE_DIR = 0o700;
const PRIVATE_FILE = 0o600;

// Self-contained on purpose: tick install copies this folder into each project, so it cannot import from src/.
function logBlock(why: string): void {
  try {
    const dir = join(process.env["ALPHONSE_ROOT"] || process.cwd(), ".planning", "alphonse");
    const rules = loadRules(join(dir, "config.json"));
    mkdirSync(dir, { recursive: true, mode: PRIVATE_DIR });
    const ts = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
    appendFileSync(
      join(dir, "audit.log"),
      `${JSON.stringify({ ts, actor: "guard", action: "blocked", job: "", detail: redact(why, rules) })}\n`,
      { mode: PRIVATE_FILE },
    );
  } catch {
    // the block must hold even when the log cannot be written
  }
}

export function block(why: string): never {
  logBlock(why);
  writeSync(
    2,
    `blocked by the alphonse policy: ${why}. Run it yourself in a terminal if you mean it.\n`,
  );
  process.exit(2);
}
