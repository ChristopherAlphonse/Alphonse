import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { STATE } from "../../../job/state.ts";
import { ask, type AskRequest } from "../ask.ts";
import { compactLimits, compactSetting, saveCompact } from "../compact.ts";
import { kiro } from "../kiro.ts";
import { enabledEngines } from "../registry.ts";
import { AuthBlocked, Busy, runAgent } from "../run.ts";

const sh = (script: string): string[] => ["sh", "-c", script];
const run = (engine: string, script: string) =>
  runAgent({ source: "test", harness: engine }, sh(script), null, process.env);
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
const REQUESTS_IN_TURN = 3;
const reply = (result: string, session: string, tokens: number) =>
  [
    { type: "assistant", message: { id: "m1", usage: { input_tokens: tokens } } },
    {
      type: "result",
      result,
      session_id: session,
      usage: { input_tokens: tokens * REQUESTS_IN_TURN },
    },
  ]
    .map((event) => JSON.stringify(event))
    .join("\n");
const SMALL = 100;
const OVER_LIMIT = 600;
const TINY = 10;
const BOARDS = ["build", "review"];
const ASK_DEFAULTS: AskRequest = {
  board: "build",
  jid: "j",
  question: "q",
  session: "",
  engine: "claude",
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
saveCompact({ on: false });
out["settingOff"] = compactSetting();
out["configAfterOff"] = JSON.parse(readFileSync(join(STATE, "config.json"), "utf8"));
saveCompact({ on: true });
out["settingOn"] = compactSetting();

out["runOk"] = await run("claude", "echo hi; echo oops >&2");
out["runFail"] = await run("opencode", "echo boom >&2; exit 3");
out["noBlockAfterPlainFailure"] = existsSync(join(STATE, "run", "auth-opencode.block"));
out["runAuth"] = await run("kiro", "echo 'Error: 401 unauthorized' >&2; exit 1");
out["blockWritten"] = existsSync(join(STATE, "run", "auth-kiro.block"));
out["blocked"] = await rejection(run("kiro", "echo never"));
out["otherEngineStillRuns"] = (await run("claude", "echo fine")).out;
const slow = run("claude", "sleep 1");
out["busy"] = await rejection(run("claude", "echo second"));
await slow;

out["noBoard"] = await askWith({ board: "nope" });
out["notEnabled"] = await askWith({ engine: "opencode" });
out["badModel"] = await askWith({ model: "a b" });
process.env["FAKE_REPLY"] = reply("hello", "s1", SMALL);
out["first"] = await askWith({});
process.env["FAKE_REPLY"] = reply("again", "s2", OVER_LIMIT);
out["second"] = await askWith({ session: "s1", effort: "bogus" });
process.env["FAKE_REPLY"] = reply("summary", "s3", TINY);
out["compacted"] = await askWith({ session: "s2" });
out["act"] = await askWith({ act: true });
out["picked"] = await askWith({ model: "opus", effort: "high", act: true });
out["calls"] = calls();
process.env["FAKE_AUTH"] = "1";
out["authFirst"] = await askWith({});
out["authSecond"] = await askWith({});

const finished = (data: object) => JSON.stringify({ type: "runFinished", data });
const kparse = (stdout: string, code = 0, err = "", session = "") =>
  kiro.parse({ code, out: stdout, err }, { session, seed: "" });
out["kiroOk"] = kparse(
  `noise\n${finished({ status: "success", finalText: " ok \n", sessionId: "k1" })}\n`,
);
out["kiroStored"] = kiro.storedSession?.();
out["kiroLastWins"] = kparse(
  `${finished({ status: "success", finalText: "old", sessionId: "k2" })}\n${finished({ status: "success", finalText: "new", sessionId: "k3" })}\n`,
);
out["kiroFailed"] = kparse(finished({ status: "error", finalText: "it broke" }), 0, "", "k3");
out["kiroClearedAfterFail"] = kiro.storedSession?.();
out["kiroNoEvent"] = kparse("garbage", 1);
out["kiroExitText"] = kparse("", 1, " stderr text ");
out["kiroEmptyAnswer"] = kparse(finished({ status: "success", finalText: "" }));
console.log(JSON.stringify(out));
