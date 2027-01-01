import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BIN = join(import.meta.dir, "..", "..", "..", "bin");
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
      ALPHONSE_STAGE: "",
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
    JSON.stringify({
      harness: "claude",
      engines: ["claude", "opencode"],
      checks,
      coverage,
      sandbox: { enabled: false },
    }),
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
  expect(job("status", "fl-1", "DONE").code).not.toBe(0); // build takes READY or BLOCKED
  expect(job("advance", "fl-1", "gate").code).not.toBe(0); // no outcome reported yet
  expect(job("status", "fl-1", "READY", "docs only").code).toBe(0);
  writeFileSync(join(wt, "new.ts"), "export const x = 1;\n");
  expect(job("advance", "fl-1", "gate").code).toBe(0);
  const gate = job("gate", "fl-1");
  expect(gate.out).toContain("GATE: PASS");
  expect(stage("fl-1")).toBe("ship"); // the gate moved the job on by itself
  writeFileSync(join(dir("fl-1"), "pr-body.md"), "STATUS: READY\n\nTitle: feat: x\n\nbody\n");
  expect((await post("/api/build/commit", { id: "fl-1" })).status).toBe(200);
  expect(git(wt, "log", "--oneline", "-1").stdout.toString()).toContain("feat: x");
  expect(job("advance", "fl-1", "ready").code).toBe(0);
  expect(stage("fl-1")).toBe("ready");
  expect(readdirSync(dir("fl-1")).filter((name) => name.startsWith("round-"))).toEqual([]);
});

test("a failing gate blocks ship and sends the job to repair", async () => {
  expect(job("create", "fl-2", "Fails", "--quick").code).toBe(0);
  writeFileSync(join(dir("fl-2"), "spec.md"), "STATUS: READY\n\nspec\n");
  await post("/api/build/approve", { id: "fl-2" });
  expect(job("status", "fl-2", "READY", "docs only").code).toBe(0);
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
  expect(stage("fl-2")).toBe("repair");
  expect(job("advance", "fl-2", "gate").code).not.toBe(0); // last round's READY does not carry over
  expect(job("advance", "fl-2", "ship").code).not.toBe(0); // a failed gate does not pass the job on
});

const gateWith = async (id: string, checks: string, coverage?: Coverage) => {
  expect(job("create", id, "Gate", "--quick").code).toBe(0);
  writeFileSync(join(dir(id), "spec.md"), "STATUS: READY\n\nspec\n");
  await post("/api/build/approve", { id });
  expect(job("status", id, "READY", "docs only").code).toBe(0);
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
  expect(stage("fl-3")).toBe("repair");
});

test("the gate itself moves a passing job on, without an advance call", async () => {
  const gate = await gateWith("fl-5", "true");
  expect(gate.out).toContain("GATE: PASS");
  expect(stage("fl-5")).not.toBe("gate");
});

const gateEditingTest = async (id: string, spec: string) => {
  const keep = "keep.test.ts";
  if (!existsSync(join(root, keep))) {
    writeFileSync(join(root, keep), "test('kept', () => expect(1).toBe(1));\n");
    git(root, "add", keep);
    git(root, "commit", "-qm", "add a test");
  }
  expect(job("create", id, "Oracle", "--quick").code).toBe(0);
  writeFileSync(join(dir(id), "spec.md"), `STATUS: READY\n\n${spec}\n`);
  await post("/api/build/approve", { id });
  expect(job("status", id, "READY").code).toBe(0);
  writeFileSync(
    join(root, ".worktrees", id, keep),
    "test('kept', () => expect(1).toBe(2));\ntest.skip('later', () => {});\n",
  );
  expect(job("advance", id, "gate").code).toBe(0);
  const gatedRound = round(id);
  const out = job("gate", id).out;
  return { out, checks: readFileSync(join(dir(id), `round-${gatedRound}`, "checks.md"), "utf8") };
};

test("the gate fails a job that rewrites or skips an existing test", async () => {
  const gate = await gateEditingTest("or-1", "spec");
  expect(gate.out).toContain("GATE: FAIL");
  expect(gate.checks).toContain("TESTS-KEPT: FAIL");
  expect(gate.checks).toContain("removed or changed lines in existing tests: keep.test.ts");
  expect(gate.checks).toContain("skip or only markers added: keep.test.ts");
  expect(stage("or-1")).toBe("repair");
  expect(readFileSync(join(dir("or-1"), "lessons.md"), "utf8")).toContain(
    "removed or changed lines in existing tests: keep.test.ts",
  );
});

test("an existing test named in the approved spec may change", async () => {
  const gate = await gateEditingTest("or-2", "Change keep.test.ts: the expected value moves to 2.");
  expect(gate.checks).toContain("TESTS-KEPT: PASS");
  expect(gate.out).toContain("GATE: PASS");
});

const gateSilencing = async (id: string, spec: string) => {
  expect(job("create", id, "Floor", "--quick").code).toBe(0);
  writeFileSync(join(dir(id), "spec.md"), `STATUS: READY\n\n${spec}\n`);
  await post("/api/build/approve", { id });
  expect(job("status", id, "READY", "no test fits").code).toBe(0);
  const worktree = join(root, ".worktrees", id);
  writeFileSync(join(worktree, "a.ts"), "// @ts-ignore\nexport const a: number = 'a';\n");
  writeFileSync(join(worktree, "fresh.ts"), "export const go = () => {\n  try {} catch {}\n};\n");
  expect(job("advance", id, "gate").code).toBe(0);
  const gatedRound = round(id);
  const out = job("gate", id).out;
  return { out, checks: readFileSync(join(dir(id), `round-${gatedRound}`, "checks.md"), "utf8") };
};

test("the gate fails a job that silences a check, and the lesson names the file and line", async () => {
  const gate = await gateSilencing("ck-1", "spec");
  expect(gate.out).toContain("GATE: FAIL");
  expect(gate.checks).toContain("CHECKS-KEPT: FAIL");
  expect(stage("ck-1")).toBe("repair");
  const lessons = readFileSync(join(dir("ck-1"), "lessons.md"), "utf8");
  expect(lessons).toContain("silenced check: a.ts: // @ts-ignore");
  expect(lessons).toContain("error swallowed by an empty handler: fresh.ts: catch {}");
});

test("files named in the approved spec may silence a check", async () => {
  const gate = await gateSilencing("ck-2", "a.ts and fresh.ts keep their suppressions.");
  expect(gate.checks).toContain("CHECKS-KEPT: PASS");
  expect(gate.out).toContain("GATE: PASS");
});

const gateLooseConfig = async (id: string, spec: string) => {
  expect(job("create", id, "Config", "--quick").code).toBe(0);
  writeFileSync(join(dir(id), "spec.md"), `STATUS: READY\n\n${spec}\n`);
  await post("/api/build/approve", { id });
  expect(job("status", id, "READY", "no test fits").code).toBe(0);
  const worktree = join(root, ".worktrees", id);
  writeFileSync(join(worktree, "tsconfig.json"), '{ "compilerOptions": { "strict": false } }\n');
  writeFileSync(join(worktree, ".eslintrc.json"), "{}\n");
  expect(job("advance", id, "gate").code).toBe(0);
  const gatedRound = round(id);
  job("gate", id);
  return readFileSync(join(dir(id), `round-${gatedRound}`, "checks.md"), "utf8");
};

test("the gate fails a job that changes the project's type config, unless the approved spec names it", async () => {
  writeFileSync(join(root, "tsconfig.json"), '{ "compilerOptions": { "strict": true } }\n');
  git(root, "add", "tsconfig.json");
  git(root, "commit", "-qm", "tsconfig");
  const refused = await gateLooseConfig("cc-1", "spec");
  expect(refused).toContain("CHECKS-KEPT: FAIL");
  expect(refused).toContain("check settings changed: tsconfig.json");
  expect(refused).not.toContain(".eslintrc.json");
  const approved = await gateLooseConfig("cc-2", "tsconfig.json turns strict off.");
  expect(approved).toContain("CHECKS-KEPT: PASS");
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
    `echo "CALL $@" >> "${seen}"\ncat >> "${seen}"\necho '{"type":"assistant","message":{"usage":{"input_tokens":150000}}}'\necho '{"type":"result","result":"the summary","session_id":"s3"}'`,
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

test("the compaction threshold is saved with the switch, and an out-of-range one is refused", async () => {
  const cfgPath = join(root, ".planning", "alphonse", "config.json");
  const before = JSON.parse(readFileSync(cfgPath, "utf8"));
  expect((await post("/api/compact", { on: true, at: 40 })).status).toBe(200);
  expect(JSON.parse(readFileSync(cfgPath, "utf8"))).toEqual({
    ...before,
    auto_compact: true,
    compact_at: 40,
  });
  expect(readFileSync(join(root, ".planning", "alphonse", "audit.log"), "utf8")).toContain(
    "on at 40%",
  );
  for (const at of [0, 96, 45.5, "40"]) {
    expect((await post("/api/compact", { on: true, at })).status).toBe(400);
  }
  expect((await post("/api/compact", { on: true, at: 50 })).status).toBe(200);
});

test("opencode chats keep one session: the board makes the id and passes it back each turn", async () => {
  const seen = join(fakeBin, "opencode-calls");
  rmSync(seen, { force: true });
  writeFileSync(join(fakeBin, "opencode"), `#!/bin/sh\necho "CALL $@" >> "${seen}"\necho "hi"\n`);
  chmodSync(join(fakeBin, "opencode"), 0o755);
  const ask = (body: object) =>
    post("/api/ask", { board: "build", id: "", question: "x", engine: "opencode", ...body }).then(
      json,
    );
  const first = await ask({});
  expect(first.session).toMatch(/^alphonse-/);
  const second = await ask({ session: first.session });
  expect(second.session).toBe(first.session);
  const calls = readFileSync(seen, "utf8").split("CALL ").slice(1);
  expect(calls[0]).toContain(`--session ${first.session}`);
  expect(calls[1]).toContain(`--session ${first.session}`);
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

test("create cuts the ticket branch itself and keeps an existing one", () => {
  const made = job("create", "nb-1", "No branch", "--quick");
  expect(made.code).toBe(0);
  expect(made.err).toBe("");
  expect(git(root, "branch", "--list", "feature/NB-1").stdout.toString()).toContain("feature/NB-1");
  git(root, "branch", "feature/NB-2");
  expect(job("create", "nb-2", "Has branch", "--quick").code).toBe(0);
});

test("approving a spec whose ticket branch was deleted is refused with the reason in the body", async () => {
  expect(job("create", "nb-3", "Approve me", "--quick").code).toBe(0);
  git(root, "branch", "-D", "feature/NB-3");
  writeFileSync(join(dir("nb-3"), "spec.md"), "STATUS: READY\n\n# Spec\n");
  const r = await post("/api/build/approve", { id: "nb-3" });
  expect(r.status).toBe(409);
  expect((await json(r)).error).toContain("feature/NB-3 does not exist");
  expect(stage("nb-3")).toBe("spec");
});

test("Post comments on a finished review job asks the agent once and queue shows it until posted.md exists", async () => {
  git(root, "switch", "-qc", "feature/FL-9");
  writeFileSync(join(root, "b.ts"), "export {};\n");
  git(root, "add", "b.ts"); // -A would commit the live board's watch.json, and switching back to main would delete it
  git(root, "commit", "-qm", "b");
  git(root, "switch", "-q", "main");
  expect(job("create", "pc-1", "Review", "--review", "main", "feature/FL-9").code).toBe(0);
  const file = join(dir("pc-1"), "job.json");
  writeFileSync(
    file,
    JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), stage: "ready" }),
  );
  expect((await post("/api/review/postcomments", { id: "pc-1" })).status).toBe(409); // no comments.md yet
  writeFileSync(join(dir("pc-1"), "comments.md"), "`a.ts:1`\nx\n");
  expect((await post("/api/review/postcomments", { id: "pc-1" })).status).toBe(200);
  expect((await post("/api/review/postcomments", { id: "pc-1" })).status).toBe(409); // already requested
  expect(job("queue").out).toMatch(/^post\tpc-1\tready\t/m);
  writeFileSync(join(dir("pc-1"), "posted.md"), "posted\n");
  expect(job("queue").out).toMatch(/^done\tpc-1\tready\t/m);
  expect((await post("/api/review/postcomments", { id: "pc-1" })).status).toBe(409); // already posted
});

test("the Post comments click hands comments.md to a kiro run that may only use the GitLab review tools, and posted.md ends the request", async () => {
  writeFileSync(
    join(fakeBin, "kiro-cli"),
    '#!/bin/sh\necho "$@" > "$ALPHONSE_ROOT/kiro-args.txt"\nid=$(echo "$@" | sed -n "s/.*alphonse job \\([a-z0-9-]*\\).*/\\1/p")\necho posted > "$ALPHONSE_ROOT/.planning/alphonse/jobs/$id/posted.md"\n',
  );
  chmodSync(join(fakeBin, "kiro-cli"), 0o755);
  const cfg = join(root, ".planning", "alphonse", "config.json");
  writeFileSync(
    cfg,
    JSON.stringify({
      harness: "claude",
      engines: ["kiro"],
      checks: "true",
      sandbox: { enabled: false },
    }),
  );
  expect(job("create", "pc-2", "Review", "--review", "main", "feature/FL-9").code).toBe(0);
  const file = join(dir("pc-2"), "job.json");
  writeFileSync(
    file,
    JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), stage: "ready" }),
  );
  writeFileSync(join(dir("pc-2"), "comments.md"), "`a.ts:1`\nx\n");
  expect((await post("/api/review/postcomments", { id: "pc-2" })).status).toBe(200);
  for (let i = 0; i < 50 && !existsSync(join(dir("pc-2"), "posted.md")); i++) {
    await Bun.sleep(100);
  }
  expect(existsSync(join(dir("pc-2"), "posted.md"))).toBe(true);
  const args = readFileSync(join(root, "kiro-args.txt"), "utf8");
  expect(args).toContain(
    "--trust-tools=execute_bash,fs_read,@gitlab/get_merge_request,@gitlab/list_merge_requests,@gitlab/save_merge_request_review",
  );
  expect(args).toContain("alphonse job pc-2");
  expect(job("queue").out).toMatch(/^done\tpc-2\tready\t/m);
});

const openPrJob = (id: string, ticket: number) => {
  expect(job("create", id, "Open PR").code).toBe(0);
  const wt = join(root, ".worktrees", id);
  expect(git(root, "worktree", "add", "-q", wt, `feature/OP-${ticket}`).exitCode).toBe(0);
  const file = join(dir(id), "job.json");
  const base = git(root, "rev-parse", "HEAD").stdout.toString().trim();
  writeFileSync(
    file,
    JSON.stringify({
      ...JSON.parse(readFileSync(file, "utf8")),
      branch: `feature/OP-${ticket}`,
      worktree: wt,
      base_commit: base,
    }),
  );
  writeFileSync(
    join(dir(id), "pr-body.md"),
    "STATUS: READY\n\nTitle: feat: op\n\n## Tests\n\nran\n",
  );
  writeFileSync(join(wt, `${id}.ts`), "export const o = 1;\n");
};

test("the Open PR/MR click pushes the branch and opens the PR on the board's own process, or leaves an openpr row", async () => {
  const remote = mkdtempSync(join(tmpdir(), "alphonse-flow-remote-"));
  git(remote, "init", "-q", "--bare", "-b", "main");
  git(root, "remote", "add", "origin", "https://github.com/o/r.git");
  git(root, "config", `url.${remote}.pushInsteadOf`, "https://github.com/o/r.git");
  writeFileSync(
    join(fakeBin, "gh"),
    `#!/bin/sh
case "$1 $2" in
  "repo view") echo '{"defaultBranchRef":{"name":"main"}}' ;;
  "pr list") echo '[]' ;;
  "pr create") cat > /dev/null; echo "https://github.com/o/r/pull/5" ;;
esac
`,
  );
  chmodSync(join(fakeBin, "gh"), 0o755);
  openPrJob("op-1", 1);
  const before = readFileSync(join(dir("op-1"), "job.json"), "utf8");
  expect((await post("/api/build/openpr", { id: "op-1" })).status).toBe(200);
  for (let i = 0; i < 100 && !existsSync(join(dir("op-1"), "pr-url.md")); i++) {
    await Bun.sleep(100);
  }
  expect(readFileSync(join(dir("op-1"), "pr-url.md"), "utf8")).toBe(
    "https://github.com/o/r/pull/5\ndraft\n",
  );
  expect(existsSync(join(dir("op-1"), "openpr-requested.md"))).toBe(false);
  expect(readFileSync(join(dir("op-1"), "job.json"), "utf8")).toBe(before);
  expect(git(remote, "branch", "--list", "feature/OP-1").stdout.toString()).toContain("OP-1");

  git(root, "remote", "set-url", "origin", "git@bitbucket.org:o/r.git");
  openPrJob("op-2", 2);
  expect((await post("/api/build/openpr", { id: "op-2" })).status).toBe(200);
  const requested = join(dir("op-2"), "openpr-requested.md");
  const refusal = "cannot open a PR/MR: bitbucket.org is neither GitHub nor GitLab";
  for (let i = 0; i < 100 && !readFileSync(requested, "utf8").includes(refusal); i++) {
    await Bun.sleep(100);
  }
  expect(readFileSync(requested, "utf8")).toContain(refusal);
  expect(job("queue").out).toMatch(/^openpr\top-2\t/m);
  rmSync(remote, { recursive: true, force: true });
});
