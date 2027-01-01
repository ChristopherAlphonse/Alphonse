import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { estimate } from "../compact.ts";

type Sent = {
  copies: number[];
  jobs: string[];
  lengths: number[];
  replaces: boolean[];
  seeded: boolean[];
  resumes: string[];
  result: { answer?: string; error?: string; session?: string; context_pct?: number };
};
type Compaction = {
  window: number;
  longAnswer: number;
  first: Sent[];
  restarted: Sent;
  after: Sent[];
};

const DRIVE_TIMEOUT_MS = 60_000;
const PERCENT = 100;
const MAX_TURN_CHARS = 400;
const ANSWER_TOKENS = estimate("ok");

// A stand-in for both CLIs: keeps the message it was sent and the session it resumed.
const FAKE_CLI = `#!/bin/sh
prev=""; resumed=""; message=""
for a in "$@"; do
  case "$prev" in --resume-id|--session) resumed="$a";; esac
  prev="$a"; message="$a"
done
echo "$resumed" >> "$FAKE_MESSAGES.sessions"
printf '%s\\0' "$message" >> "$FAKE_MESSAGES"
reply="$FAKE_REPLY"
sleep "$FAKE_SECONDS"
printf '%s\\n' "$reply"
`;

let root = "";
let chats: Record<string, Record<string, Sent[]>> = {};
let refused: Record<string, { error?: string }> = {};
let unsized: Sent[] = [];
let compaction: Compaction;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "board-instructions-"));
  const bin = join(root, "bin");
  mkdirSync(bin);
  for (const name of ["kiro-cli", "opencode"]) {
    writeFileSync(join(bin, name), FAKE_CLI);
    chmodSync(join(bin, name), 0o755);
  }
  const run = Bun.spawn([process.execPath, join(import.meta.dir, "instructions-drive.ts")], {
    cwd: root,
    env: {
      ...process.env,
      ALPHONSE_ROOT: root,
      FAKE_MESSAGES: join(root, "messages"),
      PATH: `${bin}${delimiter}${process.env["PATH"] ?? ""}`,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([
    new Response(run.stdout).text(),
    new Response(run.stderr).text(),
  ]);
  expect(await run.exited, stderr).toBe(0);
  const out = JSON.parse(stdout.trim().split("\n").at(-1) ?? "");
  ({ unsized, compaction } = out);
  chats = { kiro: out.kiro, opencode: out.opencode };
  refused = { kiro: out.kiro.refused, opencode: out.opencode.refused };
}, DRIVE_TIMEOUT_MS);
afterAll(() => rmSync(root, { recursive: true, force: true }));

const copies = (turns: Sent[] | undefined) => turns?.flatMap((turn) => turn.copies);

describe.each(["kiro", "opencode"])("%s", (engine) => {
  test("a three-turn chat carries the instructions once", () => {
    const turns = chats[engine]?.["three"] ?? [];
    expect(copies(turns)).toEqual([1, 0, 0]);
    for (const { lengths } of turns.slice(1)) {
      expect(lengths[0]).toBeLessThan(MAX_TURN_CHARS);
    }
  });

  test("two jobs each get the instructions once, and every message names its job", () => {
    const turns = chats[engine]?.["twoJobs"] ?? [];
    expect(copies(turns)).toEqual([1, 1, 0, 0]);
    expect(turns.flatMap((turn) => turn.jobs)).toEqual(["ACME-1", "ACME-2", "ACME-1", "ACME-2"]);
  });

  test("they are sent again after the CLI compacted its own session", () => {
    expect(copies(chats[engine]?.["compacted"])).toEqual([1, 0, 1, 0]);
  });

  test("they are sent again when Act mode changes, in both directions", () => {
    const turns = chats[engine]?.["act"] ?? [];
    expect(copies(turns)).toEqual([1, 0, 1, 0, 1]);
    expect(turns.flatMap((turn) => turn.replaces)).toEqual([false, false, true, false, true]);
  });

  test("they are sent again when a standing rule or the board changes", () => {
    expect(copies(chats[engine]?.["rule"])).toEqual([1, 0, 1, 0]);
    expect(copies(chats[engine]?.["board"])).toEqual([1, 1]);
  });

  test("they are sent again after a failed turn", () => {
    const turns = chats[engine]?.["failed"] ?? [];
    expect(turns[1]?.result.error).toStartWith("broke");
    expect(copies(turns)).toEqual([1, 0, 1, 0]);
  });

  test("they are sent to a session this server does not know", () => {
    expect(copies(chats[engine]?.["unknown"])).toEqual([1]);
  });

  test("they are sent again when the CLI answered from another session", () => {
    expect(copies(chats[engine]?.["moved"])).toEqual([1, 0, 1]);
  });

  test("a message refused as busy never reached the chat, so nothing is sent again", () => {
    expect(refused[engine]?.error).toContain("another agent is running");
    expect(copies(chats[engine]?.["busy"])).toEqual([1, 0]);
  });
});

test("opencode gets them every time while it reports no sizes to spot a compaction by", () => {
  expect(copies(unsized)).toEqual([1, 1]);
});

const sentTokens = (turns: Sent[]) =>
  turns.flatMap((turn) => turn.lengths).reduce((total, length) => total + Math.ceil(length / 4), 0);
const pct = (tokens: number) => Math.round((tokens * PERCENT) / compaction.window);

test("kiro's size estimate is exactly the messages sent and the answers", () => {
  const [a1, b1, a2] = compaction.first;
  if (!a1 || !b1 || !a2) {
    throw new Error("missing turns");
  }
  expect(a1.result.context_pct).toBe(pct(sentTokens([a1]) + ANSWER_TOKENS));
  expect(b1.result.context_pct).toBe(pct(sentTokens([b1]) + ANSWER_TOKENS));
  expect(a2.result.context_pct).toBe(
    pct(sentTokens([a1, a2]) + ANSWER_TOKENS + Math.ceil(compaction.longAnswer / 4)),
  );
});

test("a kiro chat past the limit compacts alone, and its new session gets the instructions", () => {
  const { first, restarted, after } = compaction;
  expect(copies(first)).toEqual([1, 1, 0]);
  expect(restarted.copies).toEqual([0, 1]);
  expect(restarted.resumes).toEqual(["compact-a", ""]);
  expect(restarted.seeded).toEqual([false, true]);
  expect(restarted.result.answer).toStartWith("Compacted the earlier chat");
  expect(copies(after)).toEqual([0, 0]);
  expect(after.flatMap((turn) => turn.resumes)).toEqual(["compact-a2", "compact-b"]);
});
