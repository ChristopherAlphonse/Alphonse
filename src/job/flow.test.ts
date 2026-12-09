import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BIN = join(import.meta.dir, "..", "..", "bin");
let root = "";
let fakeBin = "";
let host = "";
let cookie = "";

const run = (tool: string, ...args: string[]) => {
  const r = Bun.spawnSync([process.execPath, join(BIN, `${tool}.ts`), ...args], {
    cwd: root,
    env: {
      ...process.env,
      ALPHONSE_ROOT: root,
      ALPHONSE_NO_WATCH: "1",
      ALPHONSE_NO_SETUP: "1",
      PATH: `${fakeBin}:${process.env["PATH"] ?? ""}`,
    },
  });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const job = (...a: string[]) => run("job", ...a);
const git = (cwd: string, ...a: string[]) => Bun.spawnSync(["git", ...a], { cwd });
const dir = (id: string) => join(root, ".planning", "alphonse", "jobs", id);
const stage = (id: string): string =>
  JSON.parse(readFileSync(join(dir(id), "job.json"), "utf8")).stage;
const round = (id: string): number =>
  JSON.parse(readFileSync(join(dir(id), "job.json"), "utf8")).round;
type Coverage = { command: string; min: number };
const setChecks = (checks: string, coverage?: Coverage) =>
  writeFileSync(
    join(root, ".planning", "alphonse", "config.json"),
    JSON.stringify({ harness: "claude", engines: ["claude", "opencode"], checks, coverage }),
  );
type Reply = {
  answer?: string;
  session?: string;
  error?: string;
  model?: string;
  context_pct?: number;
};
const json = async (r: Response): Promise<Reply> => {
  const v: unknown = await r.json();
  if (typeof v !== "object" || v === null) {
    throw new Error("reply is not a JSON object");
  }
  return v;
};
const post = (path: string, body: object) =>
  fetch(`http://${host}${path}`, {
    method: "POST",
    headers: { cookie, "x-alphonse": "1" },
    body: JSON.stringify(body),
  });

const fakeClaude = (script: string) => {
  writeFileSync(join(fakeBin, "claude"), `#!/bin/sh\n${script}\n`);
  chmodSync(join(fakeBin, "claude"), 0o755);
};

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "alphonse-flow-"));
  fakeBin = mkdtempSync(join(tmpdir(), "alphonse-fakebin-"));
  fakeClaude(
    `echo '{"result":"hello from claude","session_id":"s1","modelUsage":{"claude-test-1":{}}}'`,
  );
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.email", "t@e.invalid");
  git(root, "config", "user.name", "T");
  writeFileSync(join(root, "a.ts"), "export {};\n");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "init");
  git(root, "branch", "feature/FL-1");
  git(root, "branch", "feature/FL-2");
  git(root, "branch", "feature/FL-3");
  git(root, "branch", "feature/FL-4");
  git(root, "branch", "feature/FL-5");
  mkdirSync(join(root, ".planning", "alphonse"), { recursive: true });
  setChecks("true");
  const ensure = run("board", "ensure");
  const url = ensure.out.trim();
  host = url.split("/")[0] ?? "";
  const login = await fetch(`http://${host}/?c=${url.split("c=")[1] ?? ""}`, {
    redirect: "manual",
  });
  cookie = (login.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
});
afterAll(() => {
  run("board", "stop");
  rmSync(root, { recursive: true, force: true });
  rmSync(fakeBin, { recursive: true, force: true });
});

test("a quick job goes spec, build, gate, ship, ready, with approval and commit made on the board", async () => {
  expect(job("create", "fl-1", "Flow", "--quick").code).toBe(0);
  writeFileSync(join(dir("fl-1"), "spec.md"), "STATUS: READY\n\nspec\n");
  expect((await post("/api/build/approve", { id: "fl-1" })).status).toBe(200);
  expect(stage("fl-1")).toBe("build"); // approving the spec moves the job on
  const wt = join(root, ".worktrees", "fl-1");
  expect(existsSync(wt)).toBe(true);
  writeFileSync(join(dir("fl-1"), "build.md"), "STATUS: READY\nNO-TESTS: docs only\n\nbuilt\n");
  writeFileSync(join(wt, "new.ts"), "export const x = 1;\n");
  expect(job("advance", "fl-1", "gate").code).toBe(0);
  const gate = job("gate", "fl-1");
  expect(gate.out).toContain("GATE: PASS");
  expect(stage("fl-1")).toBe("ship"); // the gate moved the job on by itself
  writeFileSync(join(dir("fl-1"), "pr-body.md"), "body\n");
  writeFileSync(join(dir("fl-1"), "commit.md"), "feat: x\n");
  expect((await post("/api/build/commit", { id: "fl-1" })).status).toBe(200);
  expect(git(wt, "log", "--oneline", "-1").stdout.toString()).toContain("feat: x");
  expect(job("advance", "fl-1", "ready").code).toBe(0);
  expect(stage("fl-1")).toBe("ready");
});

test("a failing gate blocks ship and sends the job back to build", async () => {
  expect(job("create", "fl-2", "Fails", "--quick").code).toBe(0);
  writeFileSync(join(dir("fl-2"), "spec.md"), "STATUS: READY\n\nspec\n");
  await post("/api/build/approve", { id: "fl-2" });
  writeFileSync(join(dir("fl-2"), "build.md"), "STATUS: READY\nNO-TESTS: docs only\n\nbuilt\n");
  writeFileSync(join(root, ".worktrees", "fl-2", "b.ts"), "export const y = 2;\n");
  setChecks("echo boom; exit 1");
  expect(job("advance", "fl-2", "gate").code).toBe(0);
  const gatedRound = round("fl-2");
  const gate = job("gate", "fl-2");
  setChecks("true");
  expect(gate.out).toContain("GATE: FAIL");
  expect(
    readFileSync(join(dir("fl-2"), `round-${gatedRound}`, "checks.md"), "utf8").includes(
      "GATE: FAIL",
    ),
  ).toBe(true);
  expect(stage("fl-2")).toBe("build"); // the gate sent it back by itself
  expect(job("advance", "fl-2", "ship").code).not.toBe(0); // a failed gate does not pass the job on
});

const gateWith = async (id: string, checks: string, coverage?: Coverage) => {
  expect(job("create", id, "Gate", "--quick").code).toBe(0);
  writeFileSync(join(dir(id), "spec.md"), "STATUS: READY\n\nspec\n");
  await post("/api/build/approve", { id });
  writeFileSync(join(dir(id), "build.md"), "STATUS: READY\nNO-TESTS: docs only\n\nbuilt\n");
  writeFileSync(join(root, ".worktrees", id, "c.ts"), "export const z = 3;\n");
  setChecks(checks, coverage);
  expect(job("advance", id, "gate").code).toBe(0);
  const gatedRound = round(id);
  const gate = job("gate", id);
  setChecks("true");
  const log = readFileSync(join(dir(id), `round-${gatedRound}`, "checks.md"), "utf8");
  return { out: gate.out, checks: log };
};

test("the gate stores check output through rtk, so a run of repeats shrinks to one line", async () => {
  const loud = "for i in $(seq 100); do echo Compiling; done; echo boom; exit 1";
  const gate = await gateWith("fl-3", loud);
  expect(gate.out).toContain("GATE: FAIL");
  expect(gate.checks).toContain("Compiling [x100]\nboom");
  expect(stage("fl-3")).toBe("build");
});

test("the gate itself moves a passing job on, without an advance call", async () => {
  const gate = await gateWith("fl-5", "true");
  expect(gate.out).toContain("GATE: PASS");
  expect(stage("fl-5")).not.toBe("gate");
});

test("advance auto refuses with the reason when no move is justified", () => {
  expect(job("create", "au-1", "Auto", "--quick").code).toBe(0);
  const r = job("advance", "au-1", "auto");
  expect(r.code).not.toBe(0);
  expect(stage("au-1")).toBe("spec");
});

test("coverage reads its percentage from the raw output, not the filtered log", async () => {
  const gate = await gateWith("fl-4", "true", {
    command: "printf '90%%\\n50%%\\n90%%\\n'",
    min: 80,
  });
  expect(gate.out).toContain("GATE: PASS");
  expect(gate.checks).toContain("changed-line coverage: 90% (min 80%)");
});

test("a chat turn goes through the agent CLI and the answer is logged", async () => {
  const res = await post("/api/ask", {
    board: "build",
    id: "fl-1",
    question: "hi",
    engine: "claude",
  });
  const out = await json(res);
  expect(out.answer).toBe("hello from claude");
  expect(out.model).toBe("claude-test-1"); // which model answered, so the board can say what Default is
  expect(out.session).toBe("s1");
  const chat = await (
    await fetch(`http://${host}/api/chat`, { headers: { cookie, "x-alphonse": "1" } })
  ).text();
  expect(chat).toContain('"question":"hi"');
});

test("a chat turn that fails to sign in blocks that engine until the user clears it", async () => {
  fakeClaude(`echo 'Not logged in' >&2; exit 1`);
  const first = await json(
    await post("/api/ask", { board: "build", id: "fl-1", question: "again", engine: "claude" }),
  );
  expect(first.error).toContain("Not logged in");
  const second = await json(
    await post("/api/ask", { board: "build", id: "fl-1", question: "again", engine: "claude" }),
  );
  expect(second.error).toContain("needs you to sign in again");
  rmSync(join(root, ".planning", "alphonse", "run", "auth-claude.block"), { force: true });
});

test("a chat turn for an unknown board or a bad model name is refused", async () => {
  const board = await json(
    await post("/api/ask", { board: "nope", id: "", question: "x", engine: "claude" }),
  );
  expect(board.error).toContain("no board");
  const model = await json(
    await post("/api/ask", {
      board: "build",
      id: "",
      question: "x",
      engine: "claude",
      model: "bad name;rm",
    }),
  );
  expect(model.error).toContain("bad model name");
});

test("the chat bar runs claude on haiku at low effort unless the user chose", async () => {
  const seen = join(fakeBin, "args");
  fakeClaude(`echo "$@" > "${seen}"\necho '{"result":"ok","session_id":"s2"}'`);
  const ask = async (body: object): Promise<string> => {
    await post("/api/ask", { board: "build", id: "", question: "x", engine: "claude", ...body });
    return readFileSync(seen, "utf8");
  };
  const act = await ask({});
  expect(act).toContain("--model haiku");
  expect(act).toContain("--effort low");
  const chosen = await ask({ model: "opus", effort: "high" });
  expect(chosen).toContain("--model opus");
  expect(chosen).toContain("--effort high");
  expect(chosen).not.toContain("--model haiku");
});

test("a chat past the compaction limit is summarised and continued in a new session; off keeps the old one", async () => {
  const seen = join(fakeBin, "calls");
  rmSync(seen, { force: true });
  fakeClaude(
    `echo "CALL $@" >> "${seen}"\ncat >> "${seen}"\necho '{"result":"the summary","session_id":"s3","usage":{"input_tokens":150000}}'`,
  );
  const ask = (body: object) =>
    post("/api/ask", { board: "build", id: "", question: "next", engine: "claude", ...body }).then(
      json,
    );
  const first = await ask({});
  expect(first.context_pct).toBe(75); // 150k of the default 200k window
  const second = await ask({ session: "s3" });
  expect(String(second.answer)).toContain("Compacted");
  const calls = readFileSync(seen, "utf8").split("CALL ").slice(1);
  expect(calls).toHaveLength(3); // first turn, summary, the new turn
  expect(calls[1]).toContain("--resume s3");
  expect(calls[1]).toContain("Summarise this conversation");
  expect(calls[2]).not.toContain("--resume");
  expect(calls[2]).toContain("Summary of the earlier chat:\nthe summary");
  // The saved board switch decides; a flag in the request body is ignored.
  expect((await post("/api/compact", { on: false })).status).toBe(200);
  const off = await ask({ session: "s3", compact: true });
  expect(String(off.answer)).not.toContain("Compacted");
  expect(readFileSync(seen, "utf8").split("CALL ").slice(1)).toHaveLength(4); // one more call, no summary
  expect((await post("/api/compact", { on: true })).status).toBe(200);
});

test("the Auto-compact switch is saved in config.json and every other key is kept", async () => {
  const cfgPath = join(root, ".planning", "alphonse", "config.json");
  const before = JSON.parse(readFileSync(cfgPath, "utf8"));
  const get = () =>
    fetch(`http://${host}/api/compact`, { headers: { cookie, "x-alphonse": "1" } }).then((r) =>
      r.json(),
    );
  expect(await get()).toEqual({ auto_compact: true, compact_at: 50 });
  expect((await post("/api/compact", { on: false })).status).toBe(200);
  expect(await get()).toEqual({ auto_compact: false, compact_at: 50 });
  expect(JSON.parse(readFileSync(cfgPath, "utf8"))).toEqual({ ...before, auto_compact: false });
  expect((await post("/api/compact", { on: "yes" })).status).toBe(400);
  expect((await post("/api/compact", {})).status).toBe(400);
  expect((await post("/api/compact", { on: true })).status).toBe(200);
  expect(JSON.parse(readFileSync(cfgPath, "utf8"))).toEqual({ ...before, auto_compact: true });
  expect(readFileSync(join(root, ".planning", "alphonse", "audit.log"), "utf8")).toContain(
    "auto-compact",
  );
});

const fakeCli = (name: string, script: string) => {
  writeFileSync(join(fakeBin, name), `#!/bin/sh\n${script}\n`);
  chmodSync(join(fakeBin, name), 0o755);
};
const OPENCODE_TURN = `echo '{"type":"step_start","sessionID":"ses_oc1","part":{}}'
echo '{"type":"text","sessionID":"ses_oc1","part":{"text":"hi from opencode"}}'`;
const KIRO_TURN = `echo '{"type":"runFinished","data":{"status":"success","finalText":"hi from kiro","sessionId":"k1"}}'`;
const chatLog = () =>
  fetch(`http://${host}/api/chat`, { headers: { cookie, "x-alphonse": "1" } }).then((r) =>
    r.text(),
  );

test("opencode chats keep one session: opencode makes the id and the board passes it back", async () => {
  const seen = join(fakeBin, "opencode-calls");
  rmSync(seen, { force: true });
  fakeCli("opencode", `echo "CALL $@" >> "${seen}"\n${OPENCODE_TURN}`);
  const ask = (body: object) =>
    post("/api/ask", { board: "build", id: "", question: "x", engine: "opencode", ...body }).then(
      json,
    );
  const first = await ask({});
  expect(first.answer).toBe("hi from opencode");
  expect(first.session).toBe("ses_oc1");
  const second = await ask({ session: first.session });
  expect(second.session).toBe("ses_oc1");
  const calls = readFileSync(seen, "utf8").split("CALL ").slice(1);
  expect(calls[0]).toContain("--format json");
  expect(calls[0]).not.toContain("--session"); // opencode refuses ids it did not make
  expect(calls[1]).toContain("--session ses_oc1");
});

test("an opencode error event is shown as the chat error", async () => {
  fakeCli(
    "opencode",
    `echo '{"type":"error","sessionID":"ses_oc2","error":{"name":"APIError","data":{"message":"bad token"}}}'`,
  );
  const out = await json(
    await post("/api/ask", { board: "build", id: "", question: "x", engine: "opencode" }),
  );
  expect(out.error).toBe("bad token");
});

test("incognito claude: no saved session, no chat log, and the earlier turns ride in the prompt", async () => {
  const seen = join(fakeBin, "incognito-calls");
  rmSync(seen, { force: true });
  fakeClaude(
    `echo "CALL $@" >> "${seen}"\ncat >> "${seen}"\necho '{"result":"secret answer","session_id":"s9"}'`,
  );
  const ask = (body: object) =>
    post("/api/ask", { board: "build", id: "", engine: "claude", incognito: true, ...body }).then(
      json,
    );
  const first = await ask({ question: "first secret" });
  expect(first.session).toMatch(/^incognito-/);
  const second = await ask({ question: "second secret", session: first.session });
  expect(second.session).toBe(first.session);
  const calls = readFileSync(seen, "utf8").split("CALL ").slice(1);
  for (const call of calls) {
    expect(call).toContain("--no-session-persistence");
    expect(call).not.toContain("--resume");
  }
  expect(calls[1]).toContain("User: first secret\n\nAgent: secret answer");
  expect(await chatLog()).not.toContain("secret");
  const ended = await (await post("/api/incognito/end", { session: first.session })).json();
  expect(ended).toEqual({ ended: true });
  const fresh = await ask({ question: "third", session: first.session });
  expect(fresh.session).not.toBe(first.session); // an ended chat starts over
});

test("incognito opencode deletes its session after each turn, and says so when it cannot", async () => {
  const seen = join(fakeBin, "opencode-incognito");
  rmSync(seen, { force: true });
  fakeCli(
    "opencode",
    `echo "CALL $@" >> "${seen}"\n[ "$1" = session ] && exit 0\n${OPENCODE_TURN}`,
  );
  const ask = (body: object) =>
    post("/api/ask", { board: "build", id: "", question: "x", engine: "opencode", incognito: true, ...body }).then(json); // oxfmt-ignore
  const first = await ask({});
  expect(first.answer).toBe("hi from opencode");
  expect(first.session).toMatch(/^incognito-/);
  await ask({ session: first.session });
  const calls = readFileSync(seen, "utf8").split("CALL ").slice(1);
  expect(calls.map((call) => call.trim())).toEqual([
    expect.stringContaining("run --auto --format json"),
    "session delete ses_oc1",
    expect.not.stringContaining("--session"),
    "session delete ses_oc1",
  ]);
  // opencode prints its errors and still exits 0.
  fakeCli(
    "opencode",
    `[ "$1" = session ] && { echo "Error: not found"; exit 0; }\n${OPENCODE_TURN}`,
  );
  const kept = await ask({});
  expect(kept.answer).toContain("opencode kept this turn's session ses_oc1");
  expect(kept.answer).toContain("opencode session delete ses_oc1");
});

test("incognito kiro deletes its session and leaves the saved kiro session alone", async () => {
  const cfgPath = join(root, ".planning", "alphonse", "config.json");
  const before = readFileSync(cfgPath, "utf8");
  writeFileSync(cfgPath, JSON.stringify({ ...JSON.parse(before), engines: ["claude", "kiro"] }));
  const saved = join(root, ".planning", "alphonse", "kiro-session");
  writeFileSync(saved, "k0\n");
  const seen = join(fakeBin, "kiro-calls");
  rmSync(seen, { force: true });
  fakeCli(
    "kiro-cli",
    `echo "CALL $@" >> "${seen}"\n[ "$2" = --delete-session ] && exit 0\n${KIRO_TURN}`,
  );
  try {
    const out = await json(
      await post("/api/ask", { board: "build", id: "", question: "kiro secret", engine: "kiro", incognito: true }),
    ); // oxfmt-ignore
    expect(out.answer).toBe("hi from kiro");
    const calls = readFileSync(seen, "utf8").split("CALL ").slice(1);
    expect(calls[0]).not.toContain("--resume-id"); // not the saved k0 chat
    expect(calls[1]?.trim()).toBe("chat --delete-session k1");
    expect(readFileSync(saved, "utf8")).toBe("k0\n");
    expect(await chatLog()).not.toContain("kiro secret");
  } finally {
    writeFileSync(cfgPath, before);
    rmSync(saved, { force: true });
  }
});

test("handoff prints the open jobs and saves them for the next session", () => {
  expect(job("create", "ho-1", "Handoff me", "--quick").code).toBe(0);
  const r = job("handoff");
  expect(r.code).toBe(0);
  expect(r.out).toContain("ho-1: Handoff me");
  expect(readFileSync(join(root, ".planning", "alphonse", "handoff.md"), "utf8")).toBe(r.out);
});

test("handoff stays under 4000 characters with many open jobs and long briefs", () => {
  for (let i = 0; i < 25; i++) {
    expect(job("create", `hc-${i}`, `Capped job ${i}`, "--quick").code).toBe(0);
    const p = join(dir(`hc-${i}`), "job.json");
    const j = JSON.parse(readFileSync(p, "utf8"));
    j.briefs = { build: "y".repeat(900) };
    writeFileSync(p, JSON.stringify(j, null, 2));
  }
  const r = job("handoff");
  expect(r.code).toBe(0);
  expect(r.out.length).toBeLessThanOrEqual(4000);
  expect(r.out).toContain("also open (see job.json):");
  for (const line of r.out.split("\n").filter((l) => l.includes("brief for"))) {
    expect(line.length).toBeLessThanOrEqual(220);
  }
  // the full brief stays on disk
  expect(JSON.parse(readFileSync(join(dir("hc-0"), "job.json"), "utf8")).briefs.build).toHaveLength(
    900,
  );
});

test("create tells you to make the ticket branch when it is missing, and stays quiet when it exists", () => {
  const missing = job("create", "nb-1", "No branch", "--quick");
  expect(missing.code).toBe(0);
  expect(missing.err).toContain("git branch feature/NB-1");
  git(root, "branch", "feature/NB-2");
  const present = job("create", "nb-2", "Has branch", "--quick");
  expect(present.code).toBe(0);
  expect(present.err).not.toContain("git branch");
});

test("approving a spec without its ticket branch is refused with the reason in the body", async () => {
  expect(job("create", "nb-3", "Approve me", "--quick").code).toBe(0);
  writeFileSync(join(dir("nb-3"), "spec.md"), "STATUS: READY\n\n# Spec\n");
  const r = await post("/api/build/approve", { id: "nb-3" });
  expect(r.status).toBe(409);
  expect((await json(r)).error).toContain("feature/NB-3 does not exist");
  expect(stage("nb-3")).toBe("spec");
});
