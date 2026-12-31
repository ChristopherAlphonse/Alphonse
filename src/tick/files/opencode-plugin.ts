import { noticeBlock } from "./shared.ts";

const HEADER = noticeBlock(
  "Runs the alphonse guard before every tool call and fails closed.",
  "It also hands the open jobs to a new session and to opencode's own compaction; that part never blocks anything.",
);

export const opencodePlugin = (
  guard: string,
  rules: string,
  job: string,
) => `${HEADER}import { spawnSync } from "node:child_process";

const GUARD = ${guard};
const RULES = ${rules};
const JOB = ${job};

const handoff = (directory) => {
  try {
    const run = spawnSync("bun", [JOB, "handoff"], { cwd: directory, env: { ...process.env, ALPHONSE_ROOT: directory }, encoding: "utf8" });
    return run.status === 0 ? run.stdout : "";
  } catch {
    return "";
  }
};

export default {
  id: "alphonse.guard",
  async setup(ctx) {
    const directory = ctx.location.directory;
    const atStart = handoff(directory); // fixed for the session, so the prompt prefix stays cacheable
    await ctx.tool.hook("execute.before", (event) => {
      const call = { tool_name: event.tool, tool_input: event.input ?? {}, cwd: directory };
      const run = spawnSync("bun", [GUARD, RULES], { input: JSON.stringify(call), encoding: "utf8" });
      if (run.status !== 0) {
        throw new Error(run.stderr || "blocked by the alphonse policy: the guard did not run");
      }
    });
    await ctx.session.hook("context", (event) => {
      if (atStart) {
        event.system.push({ type: "text", text: atStart });
      }
    });
    await ctx.session.hook("compaction", (event) => {
      const now = handoff(directory);
      if (now) {
        event.system.push({ type: "text", text: now });
      }
    });
  },
};
`;
