import { expect, test } from "bun:test";
import {
  answer,
  inRoot,
  makeRoot,
  removeRoot,
  src,
  writeConfig,
} from "../../../tick/test/fixture.ts";

test("a chat never runs as a stage pass, whatever shell started the board", () => {
  const root = makeRoot();
  writeConfig(root, { harness: "claude" });
  const run = inRoot(
    root,
    `import { runAgent } from ${src("board/engines/run.ts")};
     const done = await runAgent({ source: "chat", harness: "claude" }, ["sh", "-c", "echo \${ALPHONSE_STAGE-unset}"], null, process.env);
     console.log(JSON.stringify(done.out.trim()));
     process.exit(0);`,
    { ALPHONSE_STAGE: "build" },
  );
  expect(answer(run)).toBe("unset");
  removeRoot(root);
});
