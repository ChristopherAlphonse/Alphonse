import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { obj, parseObj, txt } from "../../../lib/value.ts";
import { STATE } from "../../../job/state.ts";
import { EXIT_TIMED_OUT } from "../../../job/usage.ts";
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

const loggedExit = () => {
  const runs = join(STATE, "runs");
  return readdirSync(runs)
    .flatMap((name) => readFileSync(join(runs, name), "utf8").split("\n"))
    .map(parseObj)
    .filter((event) => event?.["alphonse"] === "end")
    .map((event) => event?.["exit"]);
};
const SHORT_LIMIT_MS = 200;
const exitsBefore = loggedExit().length;
out["timedOut"] = await rejection(
  runAgent({ source: "test", harness: "claude" }, sh("sleep 3"), null, process.env, SHORT_LIMIT_MS),
);
out["timedOutExits"] = loggedExit().filter((exit) => exit === EXIT_TIMED_OUT).length;
await run("claude", "kill -9 $$");
out["exitsAfterKill"] = loggedExit().filter((exit) => exit === EXIT_TIMED_OUT).length;
out["exitsAdded"] = loggedExit().length - exitsBefore;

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
process.env["FAKE_REPLY"] = JSON.stringify({
  type: "result",
  is_error: true,
  errors: ["No conversation found with session ID: gone"],
});
out["claudeLost"] = await askWith({ session: "gone" });
process.env["FAKE_AUTH"] = "1";
out["authFirst"] = await askWith({});
out["authSecond"] = await askWith({});

rmSync(join(STATE, "run", "auth-kiro.block"));
saveCompact({ on: false });
const askKiro = (session: string) => askWith({ engine: "kiro", session });
const callsBeforeKiro = calls().length;
process.env["FAKE_KIRO_NEW_SESSION"] = "chat-a";
out["kiroChatA"] = await askKiro("");
process.env["FAKE_KIRO_NEW_SESSION"] = "chat-b";
out["kiroChatB"] = await askKiro("");
await askKiro("chat-a");
await askKiro("chat-b");
process.env["FAKE_KIRO_FAIL"] = "1";
out["kiroNewChatFailed"] = await askKiro("");
out["kiroResumeFailed"] = await askKiro("chat-a");
delete process.env["FAKE_KIRO_FAIL"];
await askKiro(txt(obj(out["kiroResumeFailed"])["session"]));
out["kiroCalls"] = calls().slice(callsBeforeKiro);

const finished = (data: object) => JSON.stringify({ type: "runFinished", data });
const kparse = (stdout: string, code = 0, err = "") =>
  kiro.parse({ code, out: stdout, err }, { session: "" });
out["kiroOk"] = kparse(
  `noise\n${finished({ status: "success", finalText: " ok \n", sessionId: "k1" })}\n`,
);
out["kiroLastWins"] = kparse(
  `${finished({ status: "success", finalText: "old", sessionId: "k2" })}\n${finished({ status: "success", finalText: "new", sessionId: "k3" })}\n`,
);
out["kiroFailed"] = kparse(finished({ status: "error", finalText: "it broke" }));
out["kiroNoEvent"] = kparse("garbage", 1);
out["kiroExitText"] = kparse("", 1, " stderr text ");
out["kiroEmptyAnswer"] = kparse(finished({ status: "success", finalText: "" }));
console.log(JSON.stringify(out));
