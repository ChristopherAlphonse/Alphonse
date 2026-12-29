import { mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { replaceFile } from "../../lib/plain-file.ts";
import { dirname, join } from "node:path";
import { need } from "../../lib/errors.ts";
import { JSON_INDENT, formatJson } from "../../lib/json.ts";
import { type Obj, arr, isObj, same, txt } from "../../lib/value.ts";
import { locked } from "../../lib/lock.ts";
import { workflowOf } from "../logic/workflow.ts";
import {
  BASE_ORDER,
  BUILTIN_IDS,
  type State,
  asState,
  checkState,
  compileState,
  loadCatalog,
  pipelineFile,
  readState,
} from "./pipeline.ts";
import { projectSkillProblems } from "./project-skills.ts";
import { ROOT, STATE, TERMINAL, allJobs, audit, isHuman } from "../state.ts";

const ADD_ARGS = 3;
const REMOVE_ARGS = 2;
const MOVE_ARGS = 3;
const PRIVATE_FILE_MODE = 0o600;
const AUDIT_DETAIL_CHARS = 200;
const AUDIT_APPLY_CHARS = 300;

const PROPOSAL_FILE = join(STATE, "pipeline-proposal.json");
const WFS = Object.keys(BASE_ORDER);
const PROPOSE_USAGE = `usage: pipeline propose add WORKFLOW NODE AFTER | remove WORKFLOW ID | move WORKFLOW ID AFTER (WORKFLOW is one of ${WFS.join(", ")}, NODE is a node from the catalog, AFTER is a stage id or start)`;
const order = (state: State, wf: string): string[] => arr(state.order[wf]).map(String);

const copyState = (snapshot: State): State => structuredClone(snapshot);
const stateKey = (snapshot: State): string => formatJson(snapshot, { sortKeys: true });

function writePrivateText(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  replaceFile(tmp, text, PRIVATE_FILE_MODE);
  renameSync(tmp, path);
}

function readProposal(): Obj | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(PROPOSAL_FILE, "utf8"));
    return isObj(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const catalogText = (cat: Record<string, Obj>): string =>
  Object.entries(cat)
    .map(([stageId, node]) => `${stageId} (${txt(node["workflow"])}: ${txt(node["label"])})`)
    .join(", ") || "none";

function place(ord: string[], sid: string, after: string): void {
  if (after === "start") {
    ord.unshift(sid);
    return;
  }
  need(
    ord.includes(after),
    `${after} is not a stage here: choose start or one of ${ord.join(", ")}`,
  );
  ord.splice(ord.indexOf(after) + 1, 0, sid);
}

function insertStage(state: State, wf: string, stage: Obj, after: string): State {
  need(
    !state.stages.some((custom) => isObj(custom) && custom["id"] === stage["id"]),
    `${txt(stage["id"])} already exists`,
  );
  const next = copyState(state);
  next.stages.push(stage);
  const ord = order(next, wf);
  place(ord, txt(stage["id"]), after);
  next.order[wf] = ord;
  return next;
}

function opAdd(state: State, wf = "", cid = "", after = ""): State {
  need(WFS.includes(wf), `workflow must be one of ${WFS.join(", ")}`);
  need(!BUILTIN_IDS.has(cid), `${cid} is a built-in stage name`);
  const cat = loadCatalog();
  const catalogNode = cat[cid];
  need(catalogNode, `${cid} is not in the node catalog. Nodes you can add: ${catalogText(cat)}`);
  need(
    catalogNode["workflow"] === wf,
    `${cid} is a ${txt(catalogNode["workflow"])} node, not a ${wf} one`,
  );
  return insertStage(
    state,
    wf,
    {
      id: cid,
      workflow: wf,
      label: catalogNode["label"] ?? "",
      brief: catalogNode["hint"] ?? "",
      ...(catalogNode["skill"] ? { skill: catalogNode["skill"] } : {}),
    },
    after,
  );
}

function opRemove(state: State, wf = "", sid = ""): State {
  need(WFS.includes(wf) && order(state, wf).includes(sid), `${sid} is not a ${wf} stage`);
  const next = copyState(state);
  next.order[wf] = order(next, wf).filter((stage) => stage !== sid);
  next.stages = next.stages.filter((custom) => !(isObj(custom) && custom["id"] === sid));
  return next;
}

function opMove(state: State, wf = "", sid = "", after = ""): State {
  need(WFS.includes(wf) && order(state, wf).includes(sid), `${sid} is not a ${wf} stage`);
  need(after !== sid, "a stage cannot follow itself");
  const next = copyState(state);
  const ord = order(next, wf).filter((stage) => stage !== sid);
  place(ord, sid, after);
  next.order[wf] = ord;
  return next;
}

function validPlaces(state: State, wf: string): string[] {
  const out: string[] = [];
  for (const after of ["start", ...order(state, wf)]) {
    try {
      const trial = insertStage(
        state,
        wf,
        { id: "zz-trial", workflow: wf, label: "Trial", brief: "" },
        after,
      );
      if (!checkState(trial).length) {
        out.push(after);
      }
    } catch {
      continue;
    }
  }
  return out;
}

function orderText(state: State): string {
  const ids = new Set(state.stages.filter(isObj).map((custom) => txt(custom["id"])));
  const comp = compileState(state);
  return WFS.map(
    (wf) =>
      `${wf}: ${(comp[wf]?.order ?? []).map((stage) => (ids.has(stage) ? `[${stage}]` : stage)).join(" > ")}`,
  ).join("\n");
}

/** The longest run of stages that kept their relative order, so a move is reported as one move. */
function stayPut(old: string[], now: string[]): Set<string> {
  let best: string[] = [];
  for (const [index, stage] of old.entries()) {
    const run = [stage];
    for (const later of old.slice(index + 1)) {
      if (now.indexOf(later) > now.indexOf(run.at(-1) ?? "")) {
        run.push(later);
      }
    }
    if (run.length > best.length) {
      best = run;
    }
  }
  return new Set(best);
}

function stageOps(old: State, now: State): string[] {
  const ops: string[] = [];
  for (const wf of WFS) {
    const oldOrder = order(old, wf);
    const newOrder = order(now, wf);
    const labels = new Map(
      now.stages.filter(isObj).map((custom) => [txt(custom["id"]), txt(custom["label"])]),
    );
    const commonA = oldOrder.filter((stage) => newOrder.includes(stage));
    const commonB = newOrder.filter((stage) => oldOrder.includes(stage));
    const keep = commonA.length ? stayPut(commonA, commonB) : new Set<string>();
    for (const [index, stage] of newOrder.entries()) {
      const before = index ? (newOrder[index - 1] ?? "start") : "start";
      if (!oldOrder.includes(stage)) {
        ops.push(`add ${stage} (${labels.get(stage) ?? stage}) after ${before} in ${wf}`);
      } else if (!keep.has(stage)) {
        ops.push(`move ${stage} after ${before} in ${wf}`);
      }
    }
    ops.push(
      ...oldOrder
        .filter((stage) => !newOrder.includes(stage))
        .map((stage) => `remove ${stage} from ${wf}`),
    );
  }
  return ops;
}

function changedIds(old: State, now: State): string[] {
  const out: string[] = [];
  for (const wf of WFS) {
    const oldOrder = order(old, wf);
    const newOrder = order(now, wf);
    const keep = stayPut(
      oldOrder.filter((stage) => newOrder.includes(stage)),
      newOrder.filter((stage) => oldOrder.includes(stage)),
    );
    out.push(...newOrder.filter((stage) => !oldOrder.includes(stage) || !keep.has(stage)));
  }
  return out;
}

const proposalState = (prop: Obj | null): State | null => {
  const proposed = asState(prop?.["state"]);
  return proposed && !checkState(proposed).length ? proposed : null;
};

export function proposalSummary(): Obj | null {
  const prop = readProposal();
  const nowState = readState(ROOT);
  const pending = proposalState(prop);
  if (!prop || !pending) {
    return null;
  }
  const ops = stageOps(nowState, pending);
  if (!ops.length) {
    return null;
  }
  const comp = compileState(pending);
  return {
    ops,
    order: Object.fromEntries(Object.entries(comp).map(([wf, composed]) => [wf, composed.order])),
    changed: changedIds(nowState, pending),
    stale: !same(prop["base"], stateKey(nowState)),
  };
}

function show(): void {
  const state = readState(ROOT);
  console.log(orderText(state));
  console.log(
    "the gate runs by itself after build and polish, and repair runs by itself when the gate fails. These stay true: build after spec; polish after build; ship last. For reviews: scope, review, report stay; report last. The prove board has one stage, prove. For security audits every built-in stage stays, so nothing goes unreviewed: the audit lanes sit between threat-map and follow-up, in any order; audit-report last.",
  );
  console.log(
    `a stage can go after: ${WFS.map((wf) => `${wf}: ${validPlaces(state, wf).join(", ")}`).join("; ")}`,
  );
  console.log(`nodes you can add: ${catalogText(loadCatalog())}`);
  const prop = proposalSummary();
  console.log(
    `pending: ${prop ? `${arr(prop["ops"]).map(txt).join("; ")} (waits for the user to click Apply on the board)` : "nothing"}`,
  );
}

function propose(op: string, args: string[]): void {
  const prop = readProposal();
  const nowState = readState(ROOT);
  const base = stateKey(nowState);
  const pending = proposalState(prop);
  const state = prop && prop["base"] === base && pending ? pending : nowState;
  const arity: Record<string, [number, number]> = {
    add: [ADD_ARGS, ADD_ARGS],
    remove: [REMOVE_ARGS, REMOVE_ARGS],
    move: [MOVE_ARGS, MOVE_ARGS],
  };
  const range = arity[op];
  need(range, PROPOSE_USAGE);
  const [minArgs, maxArgs] = range;
  need(minArgs <= args.length && args.length <= maxArgs, PROPOSE_USAGE);
  const ops: Record<string, (snapshot: State, wf: string, sid: string, after: string) => State> = {
    add: opAdd,
    remove: opRemove,
    move: opMove,
  };
  const run = ops[op];
  need(run, PROPOSE_USAGE);
  const [wf = "", sid = "", after = ""] = args;
  const next = run(state, wf, sid, after);
  const errs = checkState(next);
  need(!errs.length, errs.join("; "));
  writePrivateText(
    PROPOSAL_FILE,
    `${formatJson({ base, state: next }, { indent: JSON_INDENT, sortKeys: true })}\n`,
  );
  audit("pipeline-propose", "", args.join(" ").slice(0, AUDIT_DETAIL_CHARS));
  console.log(orderText(next));
  console.log(
    `proposed: ${stageOps(nowState, next).join("; ")}. Nothing changes until the user clicks Apply on the board.`,
  );
}

function check(): void {
  readState(ROOT); // throws Refused with every problem when pipeline.json is invalid
  const problems = projectSkillProblems(ROOT);
  need(!problems.length, problems.join("; "));
  console.log("ok");
}

function clear(): void {
  rmSync(PROPOSAL_FILE, { force: true });
  console.log("pending change discarded");
}

function apply(): void {
  const prop = readProposal();
  const nowState = readState(ROOT);
  const pending = proposalState(prop);
  need(prop && pending, "no pending pipeline change");
  need(
    prop["base"] === stateKey(nowState),
    "the pipeline changed since this was proposed: discard it and propose again",
  );
  const comp = compileState(pending);
  const parked = new Set(["gate", "repair", ...TERMINAL, "needs-human"]);
  const stuck = allJobs()
    .filter((job) => {
      const next = comp[workflowOf(job)]?.next ?? {};
      const stageRemoved = !(job.stage in next) && !parked.has(job.stage);
      const parkedFromRemoved =
        job.stage === "needs-human" &&
        job.parked_from !== undefined &&
        !parked.has(job.parked_from) &&
        !(job.parked_from in next);
      return stageRemoved || parkedFromRemoved;
    })
    .map((job) => job.id);
  need(
    !stuck.length,
    `jobs are at a stage this removes (${stuck.join(", ")}): finish or move them first`,
  );
  writePrivateText(
    pipelineFile(ROOT),
    `${formatJson(pending, { indent: JSON_INDENT, sortKeys: true })}\n`,
  );
  rmSync(PROPOSAL_FILE, { force: true });
  audit("pipeline-apply", "", stageOps(nowState, pending).join("; ").slice(0, AUDIT_APPLY_CHARS));
  console.log(orderText(pending));
}

export function cmdPipeline(...args: string[]): void {
  locked(STATE, () => {
    need(
      args.length,
      "usage: pipeline show | check | propose add|remove|move ... | clear | apply | discard",
    );
    const [sub = "", ...rest] = args;
    if (sub === "show") {
      return show();
    }
    if (sub === "check") {
      return check();
    }
    if (sub === "apply" || sub === "discard" || sub === "clear") {
      need(!rest.length, `pipeline ${sub} takes no arguments`);
      if (sub !== "clear") {
        need(isHuman(), "this is a human action, use the board");
      }
      return sub === "apply" ? apply() : clear();
    }
    need(sub === "propose" && rest.length, PROPOSE_USAGE);
    const [op = "", ...opArgs] = rest;
    return propose(op, opArgs);
  });
}
