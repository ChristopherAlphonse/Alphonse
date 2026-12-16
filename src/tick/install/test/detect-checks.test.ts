import { afterEach, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { answer, inRoot, makeRoot, removeRoot, src } from "../../test/fixture.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    removeRoot(root);
  }
});

function detect(files: Record<string, string>): unknown {
  const root = makeRoot();
  roots.push(root);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return answer(
    inRoot(
      root,
      `import { detectChecks } from ${src("tick/install/detect-checks.ts")};
       console.log(JSON.stringify(detectChecks()));`,
    ),
  );
}

const pkg = (scripts: Record<string, string>) => ({
  "package.json": JSON.stringify({ scripts }),
});

test("a project with no known build files has no checks", () => {
  expect(detect({})).toBe("");
});

test("a lone npm test script is stored as a bare command string", () => {
  expect(detect(pkg({ test: "vitest" }))).toBe("npm test");
});

test("lint and a type script join the test command in a map", () => {
  expect(detect(pkg({ test: "x", lint: "y", typecheck: "z" }))).toEqual({
    test: "npm test",
    lint: "npm run lint",
    types: "npm run typecheck",
  });
});

test("the type script is found under typecheck, type-check or types, in that order", () => {
  expect(detect(pkg({ test: "x", "type-check": "a", types: "b" }))).toEqual({
    test: "npm test",
    types: "npm run type-check",
  });
  expect(detect(pkg({ test: "x", types: "b" }))).toEqual({
    test: "npm test",
    types: "npm run types",
  });
  expect(detect(pkg({ test: "x", typecheck: "a", "type-check": "b" }))).toEqual({
    test: "npm test",
    types: "npm run typecheck",
  });
});

test("npm's placeholder test script does not count, so the next kind of project is tried", () => {
  const placeholder = pkg({ test: 'echo "Error: no test specified" && exit 1' });
  expect(detect(placeholder)).toBe("");
  expect(detect({ ...placeholder, "go.mod": "module x\n" })).toEqual({
    test: "go test ./...",
    lint: "go vet ./...",
  });
});

test("an npm test script wins over go.mod and pytest.ini", () => {
  expect(detect({ ...pkg({ test: "x" }), "go.mod": "module x\n", "pytest.ini": "" })).toBe(
    "npm test",
  );
});

test("a package.json without scripts is not an npm project", () => {
  expect(detect({ "package.json": "{}" })).toBe("");
});

test("pytest.ini means pytest alone", () => {
  expect(detect({ "pytest.ini": "" })).toBe("pytest");
});

test("pyproject adds ruff and mypy only when it configures them", () => {
  expect(detect({ "pyproject.toml": "[tool.pytest.ini_options]\n" })).toBe("pytest");
  expect(
    detect({ "pyproject.toml": "[tool.pytest.ini_options]\n[tool.ruff]\n[tool.mypy]\n" }),
  ).toEqual({ test: "pytest", lint: "ruff check .", types: "mypy ." });
  expect(detect({ "pyproject.toml": "[tool.pytest]\n[tool.ruff.lint]\n" })).toEqual({
    test: "pytest",
    lint: "ruff check .",
  });
});

test("a pyproject that never mentions pytest has no checks", () => {
  expect(detect({ "pyproject.toml": "[tool.ruff]\n" })).toBe("");
});

test("a .NET solution wins over a pyproject that only carries deploy tooling", () => {
  expect(
    detect({
      "pyproject.toml": "[tool.pytest.ini_options]\n",
      "src/App.sln": "",
    }),
  ).toBe("dotnet test src/App.sln");
});

test("a root solution is preferred over one under src", () => {
  expect(detect({ "App.slnx": "", "src/Other.sln": "" })).toBe("dotnet test App.slnx");
});
