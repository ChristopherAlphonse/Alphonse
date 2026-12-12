import { join } from "node:path";
import { audit } from "../../lib/time.ts";
import { ROOT, SKILL } from "../core/env.ts";

export const STATE = join(ROOT, ".planning", SKILL);

export const log = (harness: string, detail: string) =>
  audit(STATE, "tick", "tick", "", `${harness}: ${detail}`);
