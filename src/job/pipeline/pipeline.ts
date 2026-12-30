import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { Refused, need } from "../../lib/errors.ts";
import { type Json, type Obj, arr, isArr, isObj, obj, txt } from "../../lib/value.ts";
import { AUDIT_LANES } from "../logic/audit-format.ts";

const SKILL_ROOT = resolve(import.meta.dir, "..", "..", "..");
const NODES_DIR = join(SKILL_ROOT, "nodes");

export const SKILLS_DIR = join(SKILL_ROOT, "skills");

export const BASE_ORDER: Record<string, string[]> = {
  build: ["shape", "spec", "build", "build-review", "polish", "ship"],
  review: ["scope", "review", "reconcile", "verify", "report"],
  prove: ["prove"],
  security: [
    "threat-map",
    "audit-access",
    "audit-payments",
    "audit-input",
    "audit-infra",
    "audit-ai-files",
    "audit-logic",
    "audit-hardening",
    "trace-flows",
    "challenge",
    "follow-up",
    "disprove",
    "investigate",
    "attack-test",
    "remediate",
    "audit-report",
  ],
};
/** Stages the engine runs when they are needed. No pipeline order lists them, so none can move or drop one. */
export const ENGINE_STAGES: Record<string, string[]> = { build: ["repair"] };
const WORKFLOWS = Object.keys(BASE_ORDER);
const BUILTIN_IDS = new Set([
  ...Object.values(BASE_ORDER).flat(),
  ...Object.values(ENGINE_STAGES).flat(),
  "gate",
  "ready",
  "failed",
  "rejected",
  "needs-human",
]);
const WHY_REQUIRED: Record<string, string> = {
  spec: "nothing is built until you approve the spec",
  build: "it is where the code gets written",
  ship: "it is where the change is committed",
  scope: "reviewers need it",
  review: "it is the review",
  report: "it is the result",
  prove: "it is the check",
  "threat-map": "every audit lane starts from it",
  ...Object.fromEntries(
    Object.keys(AUDIT_LANES).map((lane) => [
      lane,
      "without it part of the audit is never reviewed",
    ]),
  ),
  "trace-flows": "it looks for what the lanes missed",
  challenge: "nothing passes until a second agent has tried to break it",
  "follow-up": "it settles what the lanes left open",
  disprove: "no finding is reported until a second agent has tried to disprove it",
  investigate: "it settles what nobody could verify",
  "attack-test": "it runs the attacks the audit only read about",
  remediate: "every confirmed finding needs a planned fix",
  "audit-report": "it is the result",
};
const REQUIRED: Record<string, string[]> = {
  build: ["spec", "build", "ship"],
  review: ["scope", "review", "report"],
  prove: ["prove"],
  security: BASE_ORDER["security"] ?? [],
};
const WORKFLOW_ERROR = `workflow must be one of ${WORKFLOWS.join(", ")}`;
const STAGE_ID = /^[a-z][a-z0-9-]{1,23}$/;
export const SKILL_NAME = /^[a-z0-9][a-z0-9-]*$/;
const MAX_CUSTOM = 12;
const MAX_LABEL = 24;
const MAX_BRIEF = 200;
const MODELS = ["large", "mid", "small"];
const isModels = (value: Json | undefined): boolean =>
  isArr(value) &&
  value.length > 0 &&
  value.every((model) => typeof model === "string" && MODELS.includes(model));
const MODEL_ERROR = `model must be a non-empty list of ${MODELS.join(", ")}`;
const WRITES = ["planning", "code", "notes"];
const NODE_FIELDS = ["id", "workflow", "skill", "model", "writes", "hint", "on_demand"];
const CATALOG_FIELDS = ["id", "workflow", "label", "skill", "model", "writes", "hint"];

export const pipelineFile = (root: string): string =>
  process.env["ALPHONSE_PIPELINE"] || join(root, ".planning", "alphonse", "pipeline.json");
const catalogDir = (): string => process.env["ALPHONSE_CATALOG"] || join(NODES_DIR, "catalog");
const isText = (value: Json | undefined): value is string => typeof value === "string";

function nodeProblems(node: Json, stem: string): string[] {
  if (!isObj(node)) {
    return ["must hold an object"];
  }
  const errs = [
    ...Object.keys(node)
      .filter((key) => !NODE_FIELDS.includes(key))
      .map((key) => `unknown field '${key}'`),
    ...NODE_FIELDS.filter(
      (field) => field !== "model" && field in node && !isText(node[field]),
    ).map((field) => `${field} must be text`),
    ...NODE_FIELDS.filter((field) => field !== "on_demand" && !(field in node)).map(
      (field) => `needs ${field}`,
    ),
    ...(isModels(node["model"]) ? [] : [MODEL_ERROR]),
  ];
  if (errs.length) {
    return errs;
  }
  const [id, wf, skill, writes] = ["id", "workflow", "skill", "writes"].map((field) =>
    txt(node[field]),
  );
  if (id !== stem) {
    errs.push(`id '${id}' does not match the file name`);
  }
  const known = [...(BASE_ORDER[wf ?? ""] ?? []), ...(ENGINE_STAGES[wf ?? ""] ?? [])];
  if (!known.includes(stem)) {
    errs.push(`${stem} is not a ${wf} stage`);
  }
  if (!WRITES.includes(writes ?? "")) {
    errs.push(`writes must be one of ${WRITES.join(", ")}`);
  }
  if (skill && !SKILL_NAME.test(skill)) {
    errs.push(`'${skill}' is not a skill name`);
  }
  return errs;
}

function catalogProblems(node: Json, stem: string): string[] {
  if (!isObj(node)) {
    return ["must hold an object"];
  }
  const errs = [
    ...Object.keys(node)
      .filter((key) => !CATALOG_FIELDS.includes(key))
      .map((key) => `unknown field '${key}'`),
    ...CATALOG_FIELDS.filter((field) => field !== "model" && !isText(node[field])).map(
      (field) => `needs ${field} as text`,
    ),
    ...(isModels(node["model"]) ? [] : [MODEL_ERROR]),
  ];
  if (errs.length) {
    return errs;
  }
  const [id, wf, label, skill, writes, hint] = [
    "id",
    "workflow",
    "label",
    "skill",
    "writes",
    "hint",
  ].map((field) => txt(node[field]));
  if (id !== stem || !STAGE_ID.test(stem) || BUILTIN_IDS.has(stem)) {
    errs.push(`id '${id}' must match the file name and not be a built-in stage`);
  }
  if (!wf || !(wf in BASE_ORDER)) {
    errs.push(WORKFLOW_ERROR);
  }
  if (writes !== "notes") {
    errs.push("writes must be notes: only build, repair and polish change code");
  }
  if (!(label && label.length <= MAX_LABEL) || !hint || hint.length > MAX_BRIEF) {
    errs.push(`label must be 1 to ${MAX_LABEL} characters and hint 1 to ${MAX_BRIEF}`);
  }
  if (skill && !SKILL_NAME.test(skill)) {
    errs.push(`'${skill}' is not a skill name`);
  }
  return errs;
}

function loadDir(
  dir: string,
  problems: (node: Json, stem: string) => string[],
): Record<string, Obj> {
  const out: Record<string, Obj> = {};
  const errs: string[] = [];
  const files = existsSync(dir)
    ? readdirSync(dir)
        .filter((file) => file.endsWith(".json"))
        .sort()
    : [];
  for (const file of files) {
    const stem = basename(file, ".json");
    let node: Json;
    try {
      node = JSON.parse(readFileSync(join(dir, file), "utf8"));
    } catch {
      errs.push(`${file}: not valid JSON`);
      continue;
    }
    errs.push(...problems(node, stem).map((problem) => `${file}: ${problem}`));
    out[stem] = obj(node);
  }
  need(!errs.length, `${dir} is not valid: ${errs.join("; ")}`);
  return out;
}

function loadNodes(): Record<string, Obj> {
  const nodes = loadDir(NODES_DIR, nodeProblems);
  const missing = [BASE_ORDER, ENGINE_STAGES]
    .flatMap((stages) => Object.values(stages).flat())
    .filter((sid) => !(sid in nodes));
  need(
    !missing.length,
    `${NODES_DIR} is not valid: ${missing.map((stage) => `no node file for ${stage}`).join("; ")}`,
  );
  return nodes;
}

export const loadCatalog = (): Record<string, Obj> => loadDir(catalogDir(), catalogProblems);

export type State = { order: Record<string, Json>; stages: Json[] };
/** The shape `checkState` needs, or null. The fields are still checked in full by `checkState`. */
export function asState(value: unknown): State | null {
  if (!isObj(value) || !isObj(value["order"]) || !Array.isArray(value["stages"])) {
    return null;
  }
  return { order: value["order"], stages: value["stages"] };
}
const defaultState = (): State => ({
  order: Object.fromEntries(Object.entries(BASE_ORDER).map(([wf, stages]) => [wf, [...stages]])),
  stages: [],
});

function checkCustom(stages: Json): string[] {
  if (!Array.isArray(stages)) {
    return ["stages must be a list"];
  }
  const errs: string[] = [];
  const seen = new Set<string>();
  if (stages.length > MAX_CUSTOM) {
    errs.push(`at most ${MAX_CUSTOM} custom stages`);
  }
  for (const custom of stages) {
    if (
      !isObj(custom) ||
      !["id", "workflow", "label", "brief"].every((field) => isText(custom[field]))
    ) {
      errs.push("each stage needs text fields id, workflow, label and brief");
      continue;
    }
    const [stageId, wf, label, brief] = ["id", "workflow", "label", "brief"].map((field) =>
      txt(custom[field]),
    );
    if (!stageId || !STAGE_ID.test(stageId)) {
      errs.push(
        `'${stageId}' is not a stage id: use 2 to 24 lowercase letters, digits or dashes, starting with a letter`,
      );
    } else if (BUILTIN_IDS.has(stageId)) {
      errs.push(`${stageId} is a built-in stage name`);
    } else if (seen.has(stageId)) {
      errs.push(`${stageId} is used twice`);
    }
    seen.add(String(stageId));
    if (!wf || !(wf in BASE_ORDER)) {
      errs.push(`${stageId}: ${WORKFLOW_ERROR}`);
    }
    if (!label || label.length > MAX_LABEL) {
      errs.push(`${stageId}: label must be 1 to ${MAX_LABEL} characters`);
    }
    if ((brief ?? "").length > MAX_BRIEF) {
      errs.push(`${stageId}: brief must be at most ${MAX_BRIEF} characters`);
    }
    const skill = custom["skill"] ?? "";
    if (skill && !(isText(skill) && missingSkills([skill]).length === 0)) {
      errs.push(
        `${stageId}: no skill named '${txt(skill)}' (alphonse ships only the skills in skills/)`,
      );
    }
  }
  return errs;
}

function orderProblems(wf: string, order: Json | undefined, customIds: Set<string>): string[] {
  const known = new Set([...(BASE_ORDER[wf] ?? []), ...customIds]);
  if (!Array.isArray(order) || !order.every(isText)) {
    return [`the ${wf} order must be a list of stage ids`];
  }
  const errs: string[] = [];
  const ids = order.map(String);
  if (new Set(ids).size !== ids.length) {
    errs.push(`a ${wf} stage appears twice`);
  }
  errs.push(
    ...ids
      .filter((stage) => !known.has(stage))
      .map(
        (stageId) =>
          `${stageId} is not a ${wf} stage (known: ${[...known].join(", ")}; add it under "stages" or run job pipeline propose add ${wf} ${stageId} AFTER)`,
      ),
  );
  errs.push(
    ...[...customIds]
      .sort()
      .filter((stage) => !ids.includes(stage))
      .map((stage) => `${stage} is defined but not placed in the ${wf} order`),
  );
  errs.push(
    ...(REQUIRED[wf] ?? [])
      .filter((stage) => !ids.includes(stage))
      .map((stage) => `${stage} cannot be removed: ${WHY_REQUIRED[stage]}`),
  );
  const before = (first: string, second: string, why: string) => {
    const [pa, pb] = [ids.indexOf(first), ids.indexOf(second)];
    if (pa >= 0 && pb >= 0 && pa > pb) {
      errs.push(why);
    }
  };
  if (wf === "build") {
    before(
      "spec",
      "build",
      "build has to come after spec: nothing is built until you approve the spec",
    );
    before("build", "polish", "polish has to come after build: it works on the code build writes");
    before(
      "build",
      "build-review",
      "build-review has to come after build: it reviews the code build writes",
    );
    if (ids.includes("ship") && ids.at(-1) !== "ship") {
      errs.push("ship has to be the last stage: it is where the branch gets its commit");
    }
  } else if (wf === "review") {
    before("scope", "review", "review has to come after scope");
    before("review", "reconcile", "reconcile has to come after review");
    before("reconcile", "verify", "verify has to come after reconcile");
    before("review", "verify", "verify has to come after review");
    if (ids.includes("report") && ids.at(-1) !== "report") {
      errs.push("report has to be the last stage");
    }
  } else if (wf === "security") {
    for (const lane of ids.filter((stage) => stage in AUDIT_LANES)) {
      before("threat-map", lane, `${lane} has to come after threat-map`);
      before(lane, "follow-up", `follow-up has to come after ${lane}: it settles its leads`);
      before(
        lane,
        "challenge",
        `challenge has to come after ${lane}: it tries to break its rulings`,
      );
    }
    before("threat-map", "trace-flows", "trace-flows has to come after threat-map");
    before("trace-flows", "challenge", "challenge has to come after trace-flows");
    before("challenge", "follow-up", "follow-up has to come after challenge: it settles its leads");
    before("follow-up", "disprove", "disprove has to come after follow-up: it checks its findings");
    before("disprove", "investigate", "investigate has to come after disprove");
    before("investigate", "attack-test", "attack-test has to come after investigate");
    before("attack-test", "remediate", "remediate has to come after attack-test");
    if (ids.includes("audit-report") && ids.at(-1) !== "audit-report") {
      errs.push("audit-report has to be the last stage");
    }
  }
  return errs;
}

export function checkState(state: State): string[] {
  const errs = checkCustom(state.stages);
  const customs = state.stages.filter(isObj);
  const idOf = (custom: Obj) => (isText(custom["id"]) ? custom["id"] : null);
  const ids = new Set(customs.map(idOf).filter((stageId): stageId is string => stageId !== null));
  const mine = (wf: string) =>
    new Set(
      customs
        .filter((custom) => custom["workflow"] === wf)
        .map(idOf)
        .filter((stageId): stageId is string => stageId !== null),
    );
  for (const wf of WORKFLOWS) {
    errs.push(...orderProblems(wf, state.order[wf], mine(wf)));
  }
  for (const wf of WORKFLOWS) {
    for (const stage of arr(state.order[wf])) {
      if (typeof stage === "string" && ids.has(stage) && !mine(wf).has(stage)) {
        errs.push(`${stage} is in the ${wf} order but belongs to another workflow`);
      }
    }
  }
  return errs;
}

/** A saved audit order with the built-in stages it lacks, each put back after every stage it follows by default. */
function withAuditStages(order: Json | undefined): Json {
  if (!Array.isArray(order)) {
    return order ?? [];
  }
  const builtIn = BASE_ORDER["security"] ?? [];
  const full = [...order];
  for (const [index, stage] of builtIn.entries()) {
    if (!full.includes(stage)) {
      const earlier = builtIn.slice(0, index).map((before) => full.indexOf(before));
      full.splice(Math.max(-1, ...earlier) + 1, 0, stage);
    }
  }
  return full;
}

export function readState(root: string): State {
  const file = pipelineFile(root);
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return defaultState();
  }
  let data: Json;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Refused(`${file} is not valid JSON`);
  }
  need(isObj(data), `${file} must hold an object`);
  const record = obj(data);
  const state = defaultState();
  state.stages = record["stages"] === undefined ? [] : arr(record["stages"]);
  if (record["order"] !== undefined && record["order"] !== null) {
    need(isObj(record["order"]), `${file}: order must be an object`);
    const given = obj(record["order"]);
    state.order = Object.fromEntries(
      WORKFLOWS.map((wf) => [wf, given[wf] ?? state.order[wf] ?? []]),
    );
    state.order["security"] = withAuditStages(state.order["security"]);
    const build = state.order["build"];
    if (Array.isArray(build)) {
      state.order["build"] = build.filter((stage) => stage !== "review" && stage !== "prove");
    }
  }
  const errs = checkState(state);
  need(!errs.length, `${file} is not valid: ${errs.join("; ")}`);
  return state;
}

export const pipelineBytes = (root: string): Buffer => {
  try {
    return readFileSync(pipelineFile(root));
  } catch {
    return Buffer.alloc(0);
  }
};

const GATE_HINT = "job gate <id>: it passes the job on, or sends it to repair";
export const NODES = loadNodes();

export const STAGE_RULES = readFileSync(join(NODES_DIR, "rules.md"), "utf8").trim();

const JOB_BIN = join(SKILL_ROOT, "bin", "job");

export const stageRules = (sid: string): string =>
  txt(NODES[sid]?.["on_demand"] ?? "")
    .replaceAll("{skills}", SKILLS_DIR)
    .replaceAll("{job}", JOB_BIN);

export function pipelineSkills(root: string): string[] {
  const stages = readState(root).stages.filter(isObj);
  return [...Object.values(NODES), ...Object.values(loadCatalog()), ...stages]
    .map((node) => txt(obj(node)["skill"]))
    .filter(Boolean);
}

export function missingSkills(names: string[], dir = SKILLS_DIR): string[] {
  return [...new Set(names)]
    .filter((name) => !SKILL_NAME.test(name) || !existsSync(join(dir, name, "SKILL.md")))
    .sort();
}
export { BUILTIN_IDS };

const stageHints = (wf: string): Record<string, string> => {
  const out = Object.fromEntries(
    [...(BASE_ORDER[wf] ?? []), ...(ENGINE_STAGES[wf] ?? [])].map((sid) => [
      sid,
      txt(NODES[sid]?.["hint"] ?? ""),
    ]),
  );
  return wf === "build" ? { ...out, gate: GATE_HINT } : out;
};

export type Comp = {
  transitions: Record<string, Set<string>>;
  hints: Record<string, string>;
  custom: Record<string, Obj>;
  order: string[];
  next: Record<string, string>;
};

/** Whether a custom stage at this place in the order may send the job back to build. One before build may not: that would skip the spec approval. */
export const canSendBack = (order: string[], stage: string): boolean =>
  order.includes("build") && order.indexOf(stage) > order.indexOf("build");

const REWORK_HINT = `, or \`${JOB_BIN} status <id> REWORK <path:line what is wrong>\` to send the work back to build, only for a blocker or major finding you verified by reading or running the code (a verdict to block or to request tests is REWORK, not BLOCKED; lesser findings are READY)`;

const customHint = (custom: Obj, sendsBack: boolean): string => {
  const skill = custom["skill"] ? `${txt(custom["skill"])} -> ` : "";
  return `${custom["brief"] ? `${txt(custom["brief"])}: ` : ""}${skill}no file: \`${JOB_BIN} status <id> READY\`${sendsBack ? REWORK_HINT : ""}, or \`${JOB_BIN} status <id> BLOCKED <why>\` if you cannot go on`;
};

export function compileState(state: State): Record<string, Comp> {
  const customs = new Map(state.stages.filter(isObj).map((custom) => [txt(custom["id"]), custom]));
  const out: Record<string, Comp> = {};
  for (const wf of WORKFLOWS) {
    const hintsBase = stageHints(wf);
    const seq = arr(state.order[wf]).map(String);
    const next: Record<string, string> = Object.fromEntries(
      seq.map((stage, index) => [stage, seq[index + 1] ?? "ready"]),
    );
    const transitions: Record<string, Set<string>> = {};
    const hints: Record<string, string> = {};
    const mine: Record<string, Obj> = {};
    for (const stage of seq) {
      const following = next[stage] ?? "ready";
      const custom = customs.get(stage);
      if (custom) {
        const sendsBack = canSendBack(seq, stage);
        transitions[stage] = new Set([following, ...(sendsBack ? ["build"] : []), "needs-human"]);
        hints[stage] = customHint(custom, sendsBack);
        mine[stage] = custom;
        continue;
      }
      hints[stage] = hintsBase[stage] ?? "";
      if (wf !== "build") {
        transitions[stage] = new Set([
          following,
          "needs-human",
          ...(stage === "scope" ? ["rejected"] : []),
          ...(stage === "prove" ? ["failed"] : []),
        ]);
      } else {
        const fixed: Record<string, string[]> = {
          shape: [following, "rejected"],
          spec: [following],
          build: ["gate", "needs-human"],
          polish: ["gate", "build", "needs-human"],
        };
        transitions[stage] = new Set(fixed[stage] ?? [following, "build", "needs-human"]);
      }
    }
    if (wf === "build") {
      hints["gate"] = hintsBase["gate"] ?? "";
      hints["repair"] = hintsBase["repair"] ?? "";
      transitions["repair"] = new Set(["gate", "build", "needs-human"]);
    }
    out[wf] = { transitions, hints, custom: mine, order: [...seq, "ready"], next };
  }
  return out;
}

let cache: { key: string; comp: Record<string, Comp> } | null = null;

export function pipeline(root: string): Record<string, Comp> {
  let key = "0:0";
  try {
    const st = statSync(pipelineFile(root));
    key = `${st.mtimeMs}:${st.size}`;
  } catch (err) {
    // A missing file is the default state; only report other failures.
    if (!(err instanceof Error && "code" in err && err.code === "ENOENT")) {
      console.log("pipeline: cannot stat pipeline.json", err);
    }
  }
  if (cache?.key !== key) {
    cache = { key, comp: compileState(readState(root)) };
  }
  return cache.comp;
}
