import { expect, test } from "bun:test";
import { join } from "node:path";

const guard = join(import.meta.dir, "..", "..", "bin", "guard.ts");

test("guard fails closed when its rules file is missing", () => {
  const event = JSON.stringify({ tool_name: "execute_bash", tool_input: { command: "ls" } });
  const result = Bun.spawnSync(["bun", guard, "/nonexistent/rules.json"], {
    stdin: new TextEncoder().encode(event),
  });
  expect(result.exitCode).toBe(2);
});
