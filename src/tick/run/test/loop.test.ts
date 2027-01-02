import { afterEach, expect, test } from "bun:test";
import { inRoot, src } from "../../test/fixture.ts";
import { ID, agentPasses, jobCall, projectAtBuild, removeProjects } from "./project-at-build.ts";

// No other timer in the loop waits this long, so the patched setTimeout knows the loop's sleep by it.
const TICK_SECONDS = 4321;
const LOOP_TIMEOUT_MS = 30_000;
const CLOCK = /^\d{2}:\d{2}:\d{2} /;
const REPORT_READY = jobCall(`status ${ID} READY done`);

afterEach(removeProjects);

/** Runs the real loop until it has slept `sleeps` times, without waiting, and returns its own lines. */
function loopLines(root: string, sleeps: number): string[] {
  const { code, out, err } = inRoot(
    root,
    `process.env.LOOP_PID = String(process.pid);
     const wait = globalThis.setTimeout;
     let left = ${sleeps};
     globalThis.setTimeout = (run, ms, ...rest) => {
       if (ms !== ${TICK_SECONDS} * 1000) {
         return wait(run, ms, ...rest);
       }
       console.log("SLEPT");
       left -= 1;
       if (!left) {
         process.exit(0);
       }
       return wait(run, 0);
     };
     const { cmdLoop } = await import(${src("tick/run/loop.ts")});
     await cmdLoop("claude", ${TICK_SECONDS}, false);
     console.log("STOPPED");
     process.exit(0);`,
  );
  expect({ code, err }).toMatchObject({ code: 0 });
  return out
    .split("\n")
    .filter((line) => CLOCK.test(line) || ["SLEPT", "STOPPED"].includes(line))
    .map((line) => line.replace(CLOCK, ""));
}

test(
  "the next stage starts without a sleep after progress, and a gate that cannot run sleeps",
  () => {
    expect(loopLines(projectAtBuild(REPORT_READY), 1)).toEqual([
      `started ${ID} build`,
      `${ID} build exit 0: ${ID}: build -> gate`,
      `started ${ID} gate`,
      `${ID} gate 1`,
      "SLEPT",
    ]);
  },
  LOOP_TIMEOUT_MS,
);

test(
  "a failing agent sleeps between passes, and every start line has its result",
  () => {
    const root = projectAtBuild("exit 7");
    const held = expect.stringContaining(`${ID} build exit 7: held`);
    expect(loopLines(root, 3)).toEqual([
      `started ${ID} build`,
      held,
      "SLEPT",
      `started ${ID} build`,
      held,
      "SLEPT",
      expect.stringContaining("stalled, click Try again on the board"),
      "SLEPT",
    ]);
    expect(agentPasses(root)).toBe(2);
  },
  LOOP_TIMEOUT_MS,
);

test(
  "agent files that vanish while the loop runs are put back before the next pass",
  () => {
    const root = projectAtBuild("rm -rf .claude/agents .claude/hooks; exit 7");
    const restored = expect.stringContaining("restored the claude files Alphonse needs");
    const held = expect.stringContaining(`${ID} build exit 7: held`);
    expect(loopLines(root, 2)).toEqual([
      `started ${ID} build`,
      held,
      "SLEPT",
      restored,
      `started ${ID} build`,
      held,
      "SLEPT",
    ]);
  },
  LOOP_TIMEOUT_MS,
);

test(
  "a job that waits on a person, and an idle loop, both sleep",
  () => {
    expect(loopLines(projectAtBuild(jobCall(`status ${ID} BLOCKED stuck`)), 3)).toEqual([
      `started ${ID} build`,
      `${ID} build exit 0: ${ID}: build -> needs-human`,
      "SLEPT",
      "idle: nothing to run",
      "SLEPT",
      "SLEPT",
    ]);
  },
  LOOP_TIMEOUT_MS,
);

test(
  "a stop that arrives during a gate ends the loop before the next stage starts",
  () => {
    const root = projectAtBuild(REPORT_READY, "claude", {
      checks: { stop: 'kill -TERM "$LOOP_PID"' },
    });
    expect(loopLines(root, 1).slice(-3)).toEqual([`started ${ID} gate`, `${ID} gate 0`, "STOPPED"]);
    expect(agentPasses(root)).toBe(1);
  },
  LOOP_TIMEOUT_MS,
);
