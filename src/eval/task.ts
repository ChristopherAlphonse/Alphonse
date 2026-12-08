// Reading a task folder's eval.json and evals/models.json. Anything missing or malformed refuses with exit 2.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { die } from "../lib/errors.ts";
import { isObj, strs } from "../lib/value.ts";

export const CLIS = ["claude", "opencode", "kiro-cli"] as const;
export type Cli = (typeof CLIS)[number];
const isCli = (value: unknown): value is Cli => CLIS.some((cli) => cli === value);

export type Task = {
  name: string;
  dir: string;
  prompt: string;
  allowed: string[];
  timeLimitSeconds: number;
};

export type ModelEntry = { id: string; cli: Cli; model: string; reps: number; reference: boolean };

const broken = (msg: string): never => die(msg, 2);

function readObject(path: string): Record<string, unknown> {
  if (!existsSync(path)) {
    return broken(`${path} is missing`);
  }
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return broken(`${path} is not valid JSON`);
  }
  return isObj(value) ? value : broken(`${path} must hold a JSON object`);
}

/** The task names under `evalsDir`: every folder that holds an eval.json. */
export function taskNames(evalsDir: string): string[] {
  return readdirSync(evalsDir, { withFileTypes: true })
    .filter(
      (dirent) => dirent.isDirectory() && existsSync(join(evalsDir, dirent.name, "eval.json")),
    )
    .map((dirent) => dirent.name)
    .sort();
}

export function readTask(evalsDir: string, name: string): Task {
  const dir = join(evalsDir, name);
  const spec = readObject(join(dir, "eval.json"));
  const allowed = strs(spec["allowed"]);
  if (
    !Array.isArray(spec["allowed"]) ||
    allowed.length !== spec["allowed"].length ||
    !allowed.length
  ) {
    return broken(`${name}/eval.json: "allowed" must be a non-empty list of paths`);
  }
  const limit = spec["timeLimitSeconds"];
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit <= 0) {
    return broken(`${name}/eval.json: "timeLimitSeconds" must be a positive whole number`);
  }
  for (const part of ["repo", "hidden"]) {
    if (!existsSync(join(dir, part))) {
      return broken(`${name}/${part}/ is missing`);
    }
  }
  const taskFile = join(dir, "repo", "TASK.md");
  if (!existsSync(taskFile)) {
    return broken(`${name}/repo/TASK.md is missing`);
  }
  return { name, dir, prompt: readFileSync(taskFile, "utf8"), allowed, timeLimitSeconds: limit };
}

/** `cli:model`, split at the first colon so a model name may hold colons itself. */
export function parseModelId(id: string): { cli: Cli; model: string } {
  const at = id.indexOf(":");
  const cli = id.slice(0, at);
  const model = id.slice(at + 1);
  if (at < 0 || !isCli(cli) || !model) {
    return broken(`'${id}' is not cli:model with cli one of ${CLIS.join(", ")}`);
  }
  return { cli, model };
}

export function readModels(path: string): ModelEntry[] {
  const raw = readObject(path)["models"];
  if (!Array.isArray(raw) || !raw.length) {
    return broken(`${path}: "models" must be a non-empty list`);
  }
  const entries = raw.map((item: unknown, index): ModelEntry => {
    const where = `${path}: models[${index}]`;
    if (!isObj(item) || typeof item["id"] !== "string") {
      return broken(`${where} needs an "id" of the form cli:model`);
    }
    const reps = item["reps"];
    if (typeof reps !== "number" || !Number.isInteger(reps) || reps < 1) {
      return broken(`${where}: "reps" must be a whole number of at least 1`);
    }
    const reference = item["reference"] ?? false;
    if (typeof reference !== "boolean") {
      return broken(`${where}: "reference" must be true or false`);
    }
    return { id: item["id"], ...parseModelId(item["id"]), reps, reference };
  });
  if (entries.filter((entry) => entry.reference).length !== 1) {
    return broken(`${path}: exactly one model must have "reference": true`);
  }
  return entries;
}
