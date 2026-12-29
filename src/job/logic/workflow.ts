import { need } from "../../lib/errors.ts";
import { arr, txt } from "../../lib/value.ts";
import { NODES, type Comp, compileState, pipeline, readState } from "../pipeline/pipeline.ts";
import { type Job, ROOT, isAudit } from "../state.ts";
import { REPAIR_STAGE } from "./repair.ts";

export const QUICK = ["spec", "build", "ship"]; // a quick build keeps the spec approval and the gate, and skips the rest

export const workflowOf = (job: Job): string => {
  if (job.review) {
    return isAudit(job) ? "security" : "review";
  }
  return job.prove ? "prove" : "build";
};

/** Workflows whose jobs never change code, so their board chat may not either. */
export const READ_ONLY_REVIEWS = new Set(["review", "security"]);

export function compOf(job: Job): Comp {
  const route = job.route;
  if (route !== "quick" && route !== "lean") {
    const comp = pipeline(ROOT)[workflowOf(job)];
    need(comp, "no such workflow");
    return comp;
  }
  const state = readState(ROOT);
  state.order["build"] = arr(state.order["build"]).filter((stage) =>
    route === "quick" ? QUICK.includes(txt(stage)) : stage !== "shape",
  );
  const build = compileState(state)["build"];
  need(build, "no build workflow");
  return build;
}

export function transitions(job: Job): Record<string, Set<string>> {
  const comp = compOf(job);
  if (workflowOf(job) !== "build") {
    return comp.transitions;
  }
  const after = comp.next[job.gate_for || "build"] || comp.next["build"] || "ready";
  return { ...comp.transitions, gate: new Set([after, REPAIR_STAGE, "needs-human"]) };
}

export function specForward(job: Job): string {
  const tos = [...(transitions(job)["spec"] ?? [])]
    .filter((stage) => stage !== "needs-human" && stage !== "rejected")
    .sort();
  need(
    tos.length === 1,
    `spec has no single forward stage: ${tos.length ? `[${tos.join(", ")}]` : "none"}`,
  );
  const [forwardStage = ""] = tos;
  return forwardStage;
}

export function stageSkill(job: Job): string {
  const node = NODES[job.stage];
  if (node) {
    return txt(node["skill"]);
  }
  return txt(compOf(job).custom[job.stage]?.["skill"] ?? "");
}
