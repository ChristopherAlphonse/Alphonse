// One adapter per CLI: the command line for a task and what its output says about the run.
// The flags are the ones Alphonse already runs (src/tick/run.ts, src/board/engines.ts). Spike A confirms them.
import type { Harness } from "../tick/env.ts";
import { isObj, obj, parseObj, txt } from "../lib/value.ts";
import type { Cli } from "./task.ts";

const PROVIDER_ERROR_CHARS = 500;

export type Usage = {
  reportedModel: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
  /** Set when the provider or CLI refused the run (unknown model, rate limit, quota, crash): the run is `broken`. */
  providerError: string | null;
};

export type Adapter = {
  harness: Harness;
  command: (model: string, prompt: string) => [string, ...string[]];
  parse: (stdout: string, stderr: string, exitCode: number) => Usage;
};

const NO_USAGE = { reportedModel: null, inputTokens: null, outputTokens: null, costUsd: null };
const num = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
const tail = (stdout: string, stderr: string): string =>
  (stderr.trim() || stdout.trim()).slice(-PROVIDER_ERROR_CHARS) || "no output";
/** A non-zero exit that was not our timeout means the CLI could not run the model. Spike A checks this per CLI. */
const exitError = (stdout: string, stderr: string, exitCode: number): string | null =>
  exitCode === 0 ? null : `exit ${exitCode}: ${tail(stdout, stderr)}`;

const lastObject = (text: string) =>
  text
    .split("\n")
    .reverse()
    .map((line) => parseObj(line.trim()))
    .find((item) => item !== null) ?? null;

/** `claude -p --output-format json` ends with one result object; `modelUsage` is what src/board/engines.ts reads. */
function parseClaude(stdout: string, stderr: string, exitCode: number): Usage {
  const result = lastObject(stdout);
  if (!result) {
    return { ...NO_USAGE, providerError: exitError(stdout, stderr, exitCode) };
  }
  const perModel = Object.entries(obj(result["modelUsage"])).filter(([, usage]) => isObj(usage));
  const sum = (keys: string[]) =>
    perModel.length
      ? perModel.reduce(
          (total, [, usage]) =>
            total + keys.reduce((subtotal, key) => subtotal + (num(obj(usage)[key]) ?? 0), 0),
          0,
        )
      : null;
  return {
    reportedModel: perModel.map(([name]) => name).join(",") || null,
    inputTokens: sum(["inputTokens", "cacheReadInputTokens", "cacheCreationInputTokens"]),
    outputTokens: sum(["outputTokens"]),
    costUsd: num(result["total_cost_usd"]),
    providerError: result["is_error"]
      ? txt(result["result"]).slice(0, PROVIDER_ERROR_CHARS) || "claude reported an error"
      : exitError(stdout, stderr, exitCode),
  };
}

/** kiro's stream-json: the last runFinished event says whether the run succeeded (src/board/engines.ts kiroResult). */
function parseKiro(stdout: string, stderr: string, exitCode: number): Usage {
  const finished = stdout
    .split("\n")
    .reverse()
    .map((line) => parseObj(line.trim()))
    .find((event) => event?.["type"] === "runFinished");
  const data = obj(finished?.["data"]);
  const failed = finished !== undefined && data["status"] !== "success";
  return {
    ...NO_USAGE,
    providerError: failed
      ? txt(data["finalText"] || data["status"]).slice(0, PROVIDER_ERROR_CHARS) || "kiro failed"
      : exitError(stdout, stderr, exitCode),
  };
}

export const ADAPTERS: Record<Cli, Adapter> = {
  claude: {
    harness: "claude",
    command: (model, prompt) => [
      "claude",
      "-p",
      "--output-format",
      "json",
      "--model",
      model,
      prompt,
    ],
    parse: parseClaude,
  },
  opencode: {
    harness: "opencode",
    command: (model, prompt) => ["opencode", "run", "--auto", "--model", model, prompt],
    // shortcut: opencode prints no usage Alphonse reads today, so tokens are null until Spike A finds a format.
    parse: (stdout, stderr, exitCode) => ({
      ...NO_USAGE,
      providerError: exitError(stdout, stderr, exitCode),
    }),
  },
  "kiro-cli": {
    harness: "kiro",
    command: (model, prompt) => [
      "kiro-cli",
      "chat",
      "--v3",
      "--no-interactive",
      "--output-format",
      "stream-json",
      "--model",
      model,
      prompt,
    ],
    parse: parseKiro,
  },
};
