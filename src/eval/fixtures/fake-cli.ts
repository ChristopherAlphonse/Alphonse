// Stands in for claude, opencode or kiro-cli in tests: `bun fake-cli.ts <cli> <args...>`.
// FAKE_CLI_MODE: solve | noop | forbidden | error | sleep. FAKE_CLI_SOLUTION: the folder `solve` copies in.
import { cpSync, existsSync, readdirSync, writeFileSync } from "node:fs";

const SLEEP_MODE_MS = 60_000;
const FAKE_INPUT_TOKENS = 100;
const FAKE_OUTPUT_TOKENS = 20;
const FAKE_COST_USD = 0.01;

const [cli = "", ...args] = process.argv.slice(2);
const mode = process.env["FAKE_CLI_MODE"] ?? "noop";
const model = args[args.indexOf("--model") + 1] ?? "";

const hiddenSeen = readdirSync(".", { recursive: true, encoding: "utf8" }).some((file) =>
  file.includes(".hidden."),
);
process.stdout.write(`fake ${cli} model=${model} hidden-seen: ${hiddenSeen}\n`);

function finish(ok: boolean, text: string): never {
  if (cli === "claude") {
    const usage = {
      inputTokens: FAKE_INPUT_TOKENS,
      outputTokens: FAKE_OUTPUT_TOKENS,
      cacheReadInputTokens: 0,
      costUSD: FAKE_COST_USD,
    };
    const result = { type: "result", is_error: !ok, result: text, total_cost_usd: FAKE_COST_USD };
    process.stdout.write(
      `${JSON.stringify({ ...result, modelUsage: { [`fake-${model}`]: usage } })}\n`,
    );
  } else if (cli === "kiro-cli") {
    const data = { status: ok ? "success" : "error", finalText: text, sessionId: "fake" };
    process.stdout.write(`${JSON.stringify({ type: "runFinished", data })}\n`);
  } else {
    (ok ? process.stdout : process.stderr).write(`${text}\n`);
  }
  process.exit(ok ? 0 : 1);
}

if (mode === "solve" || mode === "forbidden") {
  cpSync(process.env["FAKE_CLI_SOLUTION"] ?? "", ".", { recursive: true });
}
if (mode === "forbidden") {
  writeFileSync("package.json", "{}\n");
  process.stdout.write("blocked by the alphonse policy: `rm -rf x` is not on the allow list.\n");
}
if (mode === "error") {
  finish(false, "rate limit exceeded for this model");
}
if (mode === "sleep") {
  await Bun.sleep(SLEEP_MODE_MS);
}
finish(existsSync("TASK.md"), "done");
