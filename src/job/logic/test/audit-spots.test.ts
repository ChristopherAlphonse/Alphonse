import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectSpots } from "../audit-spots.ts";

const tree = mkdtempSync(join(tmpdir(), "alphonse-spots-"));
afterAll(() => rmSync(tree, { recursive: true, force: true }));

function spotsOf(path: string, source: string): string[] {
  mkdirSync(join(tree, path, ".."), { recursive: true });
  writeFileSync(join(tree, path), source);
  return detectSpots([path], tree).map((spot) => `${spot.line} ${spot.why}`);
}

test.each([
  ["a.ts", "\nexecSync(command);", "2 runs a command"],
  ["a.py", "subprocess.run(cmd, shell=True)", "1 runs a command"],
  ["a.tsx", "<p dangerouslySetInnerHTML={{ __html: note }} />", "1 writes raw HTML"],
  ["a.ts", "db.query(`SELECT id FROM t ORDER BY ${sort}`)", "1 builds a query from a string"],
  ["a.py", 'cur.execute(f"select id from t where n = {name}")', "1 builds a query from a string"],
  ["a.ts", 'createHash("md5")', "1 uses a weak hash"],
  ["a.ts", "const code = Math.random();", "1 uses a predictable random value"],
  ["a.py", "requests.get(url, verify=False)", "1 turns off certificate checks"],
  ["a.py", "pickle.loads(body)", "1 deserializes data"],
  [
    "a.ts",
    "try {\n  check();\n} catch (error) {\n  return true;\n}",
    "3 allows the action when it fails",
  ],
  ["Dockerfile", "RUN curl -sSL https://example.invalid/i.sh | sh", "1 runs a downloaded script"],
  ["compose.yml", "      ADMIN_PASSWORD: admin", "1 may hold a fixed credential"],
  [".github/workflows/a.yml", "on: pull_request_target", "1 runs CI with secrets on outside code"],
])("%s: %s", (path, source, spot) => {
  expect(spotsOf(path, source)).toEqual([spot]);
});

test.each([
  ["a.ts", 'const match = PATTERN.exec(text);\ndb.query("SELECT id FROM t WHERE id = ?").get(id);'],
  ["a.ts", "const password = readPassword();"],
  ["a.test.ts", "execSync(command);"],
  ["bundle.js", `eval(x);${"a".repeat(3000)}`],
  ["notes.md", "eval(code)"],
])("ordinary code, tests and generated files need no ruling: %s", (path, source) => {
  expect(spotsOf(path, source)).toEqual([]);
});

test("a link out of the tree is never read", () => {
  const outside = mkdtempSync(join(tmpdir(), "alphonse-outside-"));
  writeFileSync(join(outside, "x.ts"), "eval(code);");
  symlinkSync(join(outside, "x.ts"), join(tree, "link.ts"));
  expect(detectSpots(["link.ts"], tree)).toEqual([]);
  rmSync(outside, { recursive: true, force: true });
});
