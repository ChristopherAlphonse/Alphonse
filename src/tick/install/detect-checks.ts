import { existsSync } from "node:fs";
import { join } from "node:path";
import { readJson } from "../../lib/json.ts";
import { type Json, type Obj, obj } from "../../lib/value.ts";
import { ROOT } from "../core/env.ts";
import { readText } from "./fs-util.ts";

type Checks = Record<string, string>;

function npmChecks(scripts: Obj): Checks {
  const found: Checks = { test: "npm test" };
  if (scripts["lint"]) {
    found["lint"] = "npm run lint";
  }
  const typecheck = ["typecheck", "type-check", "types"].find((name) => scripts[name]);
  if (typecheck) {
    found["types"] = `npm run ${typecheck}`;
  }
  return found;
}

function pytestChecks(py: string): Checks {
  const found: Checks = { test: "pytest" };
  if (py.includes("[tool.ruff")) {
    found["lint"] = "ruff check .";
  }
  if (py.includes("[tool.mypy")) {
    found["types"] = "mypy .";
  }
  return found;
}

function detectedChecks(): Checks {
  const pkgPath = join(ROOT, "package.json");
  const scripts = existsSync(pkgPath) ? obj(obj(readJson(pkgPath))["scripts"]) : {};
  const py = readText(join(ROOT, "pyproject.toml")) ?? "";
  const test = scripts["test"];
  const hasRealTestScript =
    typeof test === "string" && test && !test.includes("no test specified");
  if (hasRealTestScript) {
    return npmChecks(scripts);
  }
  if (existsSync(join(ROOT, "go.mod"))) {
    return { test: "go test ./...", lint: "go vet ./..." };
  }
  if (existsSync(join(ROOT, "pytest.ini")) || py.includes("pytest")) {
    return pytestChecks(py);
  }
  return {};
}

export function detectChecks(): Json {
  const found = detectedChecks();
  const keys = Object.keys(found);
  const isTestOnly = keys.join() === "test";
  if (isTestOnly) {
    return found["test"] ?? "";
  }
  return keys.length ? found : "";
}
