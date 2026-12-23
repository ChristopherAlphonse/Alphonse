import { afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { answer, inRoot, makeRoot, removeRoot, src, writeConfig } from "../../tick/test/fixture.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    removeRoot(root);
  }
});

function project(command?: unknown): string {
  const root = makeRoot();
  roots.push(root);
  writeConfig(root, {
    harness: "claude",
    ...(command === undefined ? {} : { audit_forward: command }),
  });
  return root;
}

const state = (root: string, file: string) => join(root, ".planning", "alphonse", file);

const run = (root: string, body: string) =>
  answer(
    inRoot(
      root,
      `import { forwardAudit } from ${src("job/audit-forward.ts")};
       import { audit } from ${src("lib/time.ts")};
       const log = (detail) => audit(${JSON.stringify(state(root, ""))}, "agent", "note", "j1", detail);
       try { console.log(JSON.stringify(await (async () => { ${body} })())); }
       catch (error) { console.log(JSON.stringify({ err: error.message })); }`,
      { ALPHONSE_HUMAN_KEY: "secret-key" },
    ),
  );

const received = (root: string) => readFileSync(join(root, "sink"), "utf8");
const details = (root: string) =>
  received(root)
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line).detail);

function sinkTo(root: string): void {
  writeConfig(root, {
    harness: "claude",
    audit_forward: ["sh", "-c", `cat >> '${join(root, "sink")}'`],
  });
}

test("each line is sent once, and only new lines are sent on the next call", () => {
  const root = project();
  sinkTo(root);
  expect(run(root, 'log("one"); return forwardAudit();')).toBe("");
  expect(run(root, 'log("two"); await forwardAudit(); return forwardAudit();')).toBe("");
  expect(details(root)).toEqual(["one", "two"]);
});

test("a failed send is reported and repeated on the next call", () => {
  const root = project(["sh", "-c", "cat > /dev/null; echo no route >&2; exit 7"]);
  expect(run(root, 'log("one"); return forwardAudit();')).toContain("exited 7: no route");
  sinkTo(root);
  expect(run(root, "return forwardAudit();")).toBe("");
  expect(details(root)).toEqual(["one"]);
});

test("an in-place rewrite that keeps the size is caught, recorded and sent again", () => {
  const root = project();
  sinkTo(root);
  run(root, 'log("one"); return forwardAudit();');
  const path = state(root, "audit.log");
  writeFileSync(path, readFileSync(path, "utf8").replace('"one"', '"two"'));
  expect(run(root, "return forwardAudit();")).toBe("");
  const [first, forged, violation] = details(root);
  expect([first, forged]).toEqual(["one", "two"]);
  expect(violation).toContain("already forwarded have changed");
});

test("a half-written last line waits until it is complete", () => {
  const root = project();
  sinkTo(root);
  run(root, 'log("one"); return forwardAudit();');
  const path = state(root, "audit.log");
  writeFileSync(path, '{"detail":"tw', { flag: "a" });
  run(root, "return forwardAudit();");
  expect(details(root)).toEqual(["one"]);
  writeFileSync(path, 'o"}\n', { flag: "a" });
  run(root, "return forwardAudit();");
  expect(details(root)).toEqual(["one", "two"]);
});

test("the command never gets the board's human key", () => {
  const root = project();
  writeConfig(root, {
    harness: "claude",
    audit_forward: ["sh", "-c", `cat > /dev/null; echo "key=$ALPHONSE_HUMAN_KEY" > '${root}/sink'`],
  });
  run(root, 'log("one"); return forwardAudit();');
  expect(received(root)).toBe("key=\n");
});

test("without audit_forward nothing is written, and a malformed or missing command is named", () => {
  const off = project();
  expect(run(off, 'log("one"); return forwardAudit();')).toBe("");
  expect(existsSync(state(off, "audit-forward.json"))).toBe(false);
  for (const bad of ["logger", [], [""], [1]]) {
    expect(run(project(bad), "return forwardAudit();")).toEqual({
      err: "audit_forward must be a command as a list of strings",
    });
  }
  expect(run(project(["no-such-program"]), 'log("one"); return forwardAudit();')).toContain(
    "no-such-program is not on PATH",
  );
});
