import { expect, test } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { LineRedactor, redact } from "../../bin/guard-lib/redact.ts";
import { startRun } from "./runlog.ts";

const fakeKey = (prefix: string, body: string) => `${prefix}${body}`;
const SECRETS = {
  aws: fakeKey("AKIA", "ABCDEFGHIJKLMNOP"),
  github: fakeKey("ghp_", "a".repeat(36)),
  anthropic: fakeKey("sk-ant-", "abcdefghijklmnopqrstuvwx"),
  slack: fakeKey("xoxb-", "1234567890-abcdefghij"),
  google: fakeKey("AIza", "A".repeat(35)),
  jwt: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk",
};

test("known token formats are replaced and named", () => {
  for (const secret of Object.values(SECRETS)) {
    const out = redact(`before ${secret} after`);
    expect(out).not.toContain(secret);
    expect(out).toContain("[REDACTED");
  }
});

test("bearer tokens, url credentials and assigned secrets lose only the secret", () => {
  expect(redact("Authorization: Bearer abcdef1234567890")).toBe(
    "Authorization: Bearer [REDACTED:token]",
  );
  expect(redact("git clone https://bob:hunter2@example.com/r.git")).toBe(
    "git clone https://[REDACTED:credentials]@example.com/r.git",
  );
  expect(redact("DB_PASSWORD=hunter2 npm start")).toBe("DB_PASSWORD=[REDACTED] npm start");
  expect(redact('{"api_key": "abc123", "name": "x"}')).toBe(
    '{"api_key": "[REDACTED]", "name": "x"}',
  );
});

test("ordinary text and counters are left alone", () => {
  for (const text of [
    "max_tokens: 100",
    "tokens 160",
    "the password field is required",
    "refusals 2",
    "git status --short",
  ]) {
    expect(redact(text)).toBe(text);
  }
});

test("a secret split across two chunks is still caught", () => {
  const redactor = new LineRedactor();
  const secret = SECRETS.github;
  const out =
    redactor.push(`token is ${secret.slice(0, 10)}`) + redactor.push(`${secret.slice(10)}\nnext\n`);
  expect(out + redactor.flush()).not.toContain(secret);
  expect(out).toContain("next");
});

test("a multi-byte character split across chunks survives", () => {
  const redactor = new LineRedactor();
  const bytes = Buffer.from("héllo wörld\n");
  const out = redactor.push(bytes.subarray(0, 2)) + redactor.push(bytes.subarray(2));
  expect(out).toBe("héllo wörld\n");
});

test("a private key block is dropped whole, and the text after it is kept", () => {
  const redactor = new LineRedactor();
  const text = [
    "before",
    "-----BEGIN RSA PRIVATE KEY-----",
    "MIIEowIBAAKCAQEA",
    "-----END RSA PRIVATE KEY-----",
    "after",
    "",
  ].join("\n");
  const out = redactor.push(text) + redactor.flush();
  expect(out).not.toContain("MIIEow");
  expect(out).toContain("[REDACTED:private-key]");
  expect(out).toContain("before");
  expect(out).toContain("after");
});

test("nothing a run persists holds the secret: output, prompt and argv", async () => {
  const secret = SECRETS.aws;
  const run = startRun("claude", ["claude", `--key=${secret}`], `use ${secret}`, {
    job: "r-1",
    stage: "build",
  });
  try {
    run.write(Buffer.from(`tool printed ${secret.slice(0, 8)}`));
    run.write(Buffer.from(`${secret.slice(8)}\n`));
    run.finish(0);
    await new Promise<void>((done) => {
      run.output.once("close", () => done());
    });
    for (const name of ["output.log", "prompt.txt", "meta.json", "result.json"]) {
      expect(readFileSync(join(run.dir, name), "utf8")).not.toContain(secret);
    }
    expect(readFileSync(join(run.dir, "output.log"), "utf8")).toContain("[REDACTED:aws-key]");
  } finally {
    rmSync(run.dir, { recursive: true, force: true });
  }
});
