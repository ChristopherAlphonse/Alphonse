import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STATE } from "../../../job/state.ts";
import { ask, type AskRequest } from "../ask.ts";
import { compactLimits, compactSetting, setAutoCompact } from "../compact.ts";
import { parseKiro, storedSession } from "../kiro.ts";
import { enabledEngines } from "../registry.ts";
import { AuthBlocked, Busy, runAgent } from "../run.ts";

const sh = (script: string): string[] => ["sh", "-c", script];
const run = (engine: string, script: string) =>
  runAgent({ source: "test", harness: engine }, sh(script), process.env);
const rejection = async (work: Promise<unknown>) => {
  try {
    await work;
    return null;
  } catch (error) {
    return {
      auth: error instanceof AuthBlocked,
      busy: error instanceof Busy,
      message: String(error instanceof Error ? error.message : error),
    };
  }
};
const finished = (data: object) => JSON.stringify({ type: "runFinished", data });
const reply = (finalText: string, sessionId: string) =>
  finished({ status: "success", finalText, sessionId });
const OVER_LIMIT_CHARS = 40_000;
const BOARDS = ["build", "review"];
const ASK_DEFAULTS: AskRequest = {
  board: "build",
  jid: "j",
  question: "q",
  engine: "kiro",
  model: "",
  effort: "",
  act: false,
  boards: BOARDS,
};
const askWith = (overrides: Partial<AskRequest>) => ask({ ...ASK_DEFAULTS, ...overrides });
const log = process.env["FAKE_LOG"] ?? "";
const calls = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").slice(0, -1) : []);
const out: Record<string, unknown> = {};

out["enabled"] = enabledEngines();
out["limits"] = compactLimits();
out["setting"] = compactSetting();
setAutoCompact(false);
out["settingOff"] = compactSetting();
out["configAfterOff"] = JSON.parse(readFileSync(join(STATE, "config.json"), "utf8"));
setAutoCompact(true);
out["settingOn"] = compactSetting();

const block = join(STATE, "run", "auth-kiro.block");
out["runOk"] = await run("kiro", "echo hi; echo oops >&2");
out["runFail"] = await run("kiro", "echo boom >&2; exit 3");
out["noBlockAfterPlainFailure"] = existsSync(block);
out["runAuth"] = await run("kiro", "echo 'Error: 401 unauthorized' >&2; exit 1");
out["blockWritten"] = existsSync(block);
out["blocked"] = await rejection(run("kiro", "echo never"));
rmSync(block);
out["runsAfterUnblock"] = (await run("kiro", "echo fine")).out;
const slow = run("kiro", "sleep 1");
out["busy"] = await rejection(run("kiro", "echo second"));
await slow;

const configPath = join(STATE, "config.json");
const savedConfig = readFileSync(configPath, "utf8");
writeFileSync(configPath, JSON.stringify({ engines: [] }));
out["notEnabled"] = await askWith({});
writeFileSync(configPath, savedConfig);
out["noBoard"] = await askWith({ board: "nope" });
out["badModel"] = await askWith({ model: "a b" });
process.env["FAKE_REPLY"] = reply("hello", "s1");
out["first"] = await askWith({});
process.env["FAKE_REPLY"] = reply("x".repeat(OVER_LIMIT_CHARS), "s2");
out["second"] = await askWith({ effort: "bogus" });
process.env["FAKE_REPLY"] = reply("summary", "s3");
out["compacted"] = await askWith({});
out["act"] = await askWith({ act: true });
out["picked"] = await askWith({ model: "claude-opus-5.5", effort: "high", act: true });
out["calls"] = calls();
process.env["FAKE_AUTH"] = "1";
out["authFirst"] = await askWith({});
out["authSecond"] = await askWith({});

const kparse = (stdout: string, code = 0, err = "", session = "") =>
  parseKiro({ code, out: stdout, err }, { session, seed: "" });
out["kiroOk"] = kparse(
  `noise\n${finished({ status: "success", finalText: " ok \n", sessionId: "k1" })}\n`,
);
out["kiroStored"] = storedSession();
out["kiroLastWins"] = kparse(
  `${finished({ status: "success", finalText: "old", sessionId: "k2" })}\n${finished({ status: "success", finalText: "new", sessionId: "k3" })}\n`,
);
out["kiroFailed"] = kparse(finished({ status: "error", finalText: "it broke" }), 0, "", "k3");
out["kiroClearedAfterFail"] = storedSession();
out["kiroNoEvent"] = kparse("garbage", 1);
out["kiroExitText"] = kparse("", 1, " stderr text ");
out["kiroEmptyAnswer"] = kparse(finished({ status: "success", finalText: "" }));
console.log(JSON.stringify(out));
