// The read side of bin/job's pipeline: built-in nodes, the catalog, and pipeline.json. Ported from bin/job (Phase 6a).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { Refused, need } from "../lib/errors.ts";
import { type Json, type Obj, arr, isArr, isObj, obj, txt } from "../lib/value.ts";

const SKILL_ROOT = resolve(import.meta.dir, "..", "..");
export const NODES_DIR = join(SKILL_ROOT, "nodes");
/** Where skill folders live: ALPHONSE_SKILLS, else `skills_dir` in the project's config.json, else the folder this repo sits in. */
export let SKILLS_DIR =
  process.env["ALPHONSE_SKILLS"] || configuredSkillsDir() || join(SKILL_ROOT, "..");

export function adoptSkillsDir(dir: string): void {
  SKILLS_DIR = dir;
}

function configuredSkillsDir(): string {
  const root = resolve(process.env["ALPHONSE_ROOT"] || process.cwd());
  try {
    const dir = JSON.parse(readFileSync(join(root, ".planning", "alphonse", "config.json"), "utf8"))
      .skills_dir;
    return typeof dir === "string" ? resolve(root, dir) : "";
  } catch {
    return "";
  }
}
export const BASE_ORDER: Record<string, string[]> = {
  build: ["shape", "spec", "build", "build-review", "polish", "ship"],
  review: ["scope", "review", "reconcile", "verify", "report"],
  prove: ["prove"],
};
const WORKFLOWS = Object.keys(BASE_ORDER);
const BUILTIN_IDS = new Set([
  ...Object.values(BASE_ORDER).flat(),
  "gate",
  "ready",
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
};
const REQUIRED: Record<string, string[]> = {
  build: ["spec", "build", "ship"],
  review: ["scope", "review", "report"],
  prove: ["prove"],
};
const STAGE_ID = /^[a-z][a-z0-9-]{1,23}$/;
const SKILL_NAME = /^[a-z0-9][a-z0-9-]*$/;
const MAX_CUSTOM = 12;
const MAX_LABEL = 24;
const MAX_BRIEF = 200;
const MODELS = ["large", "mid", "small"];
/** A stage's model: tiers in preference order. The first one the CLI maps wins (see files.ts). */
const isModels = (v: Json | undefined): boolean =>
  isArr(v) && v.length > 0 && v.every((m) => typeof m === "string" && MODELS.includes(m));
const MODEL_ERROR = `model must be a non-empty list of ${MODELS.join(", ")}`;
const WRITES = ["planning", "code", "notes"];
const NODE_FIELDS = ["id", "workflow", "skill", "model", "writes", "hint", "on_demand"];
const CATALOG_FIELDS = ["id", "workflow", "label", "skill", "model", "writes", "hint"];

export const pipelineFile = (root: string): string =>
  process.env["ALPHONSE_PIPELINE"] || join(root, ".planning", "alphonse", "pipeline.json");
const catalogDir = (): string => process.env["ALPHONSE_CATALOG"] || join(NODES_DIR, "catalog");
const isText = (v: Json | undefined): v is string => typeof v === "string";

function nodeProblems(n: Json, stem: string): string[] {
  if (!isObj(n)) {
    return ["must hold an object"];
  }
  const errs = [
    ...Object.keys(n)
      .filter((k) => !NODE_FIELDS.includes(k))
      .map((k) => `unknown field '${k}'`),
    ...NODE_FIELDS.filter((k) => k !== "model" && k in n && !isText(n[k])).map((k) => `${k} must be text`),
    ...NODE_FIELDS.filter((k) => k !== "on_demand" && !(k in n)).map((k) => `needs ${k}`),
    ...(isModels(n["model"]) ? [] : [MODEL_ERROR]),
  ];
  if (errs.length) {
    return errs;
  }
  const [id, wf, skill, writes] = ["id", "workflow", "skill", "writes"].map((k) => txt(n[k]));
  if (id !== stem) {
    errs.push(`id '${id}' does not match the file name`);
  }
  if (!wf || !(wf in BASE_ORDER) || !BASE_ORDER[wf]?.includes(stem)) {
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

function catalogProblems(n: Json, stem: string): string[] {
  if (!isObj(n)) {
    return ["must hold an object"];
  }
  const errs = [
    ...Object.keys(n)
      .filter((k) => !CATALOG_FIELDS.includes(k))
      .map((k) => `unknown field '${k}'`),
    ...CATALOG_FIELDS.filter((k) => k !== "model" && !isText(n[k])).map((k) => `needs ${k} as text`),
    ...(isModels(n["model"]) ? [] : [MODEL_ERROR]),
  ];
  if (errs.length) {
    return errs;
  }
  const [id, wf, label, skill, writes, hint] = ["id", "workflow", "label", "skill", "writes", "hint"].map((k) => txt(n[k]));
  if (id !== stem || !STAGE_ID.test(stem) || BUILTIN_IDS.has(stem)) {
    errs.push(`id '${id}' must match the file name and not be a built-in stage`);
  }
  if (!wf || !(wf in BASE_ORDER)) {
    errs.push("workflow must be build, review or prove");
  }
  if (writes !== "notes") {
    errs.push("writes must be notes: only build and polish change code");
  }
  if (!(label && label.length <= MAX_LABEL) || !hint || hint.length > MAX_BRIEF) {
    errs.push(`label must be 1 to ${MAX_LABEL} characters and hint 1 to ${MAX_BRIEF}`);
  }
  if (skill && !SKILL_NAME.test(skill)) {
    errs.push(`'${skill}' is not a skill name`);
  }
  return errs;
}

function loadDir(dir: string, problems: (n: Json, stem: string) => string[]): Record<string, Obj> {
  const out: Record<string, Obj> = {};
  const errs: string[] = [];
  const files = existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith(".json"))
        .sort()
    : [];
  for (const f of files) {
    const stem = basename(f, ".json");
    let n: Json;
    try {
      n = JSON.parse(readFileSync(join(dir, f), "utf8"));
    } catch {
      errs.push(`${f}: not valid JSON`);
      continue;
    }
    errs.push(...problems(n, stem).map((e) => `${f}: ${e}`));
    out[stem] = obj(n);
  }
  need(!errs.length, `${dir} is not valid: ${errs.join("; ")}`);
  return out;
}

/** Every built-in stage's contract from nodes/<id>.json. Fails closed. */
export function loadNodes(): Record<string, Obj> {
  const nodes = loadDir(NODES_DIR, nodeProblems);
  const missing = Object.values(BASE_ORDER)
    .flat()
    .filter((sid) => !(sid in nodes));
  need(
    !missing.length,
    `${NODES_DIR} is not valid: ${missing.map((s) => `no node file for ${s}`).join("; ")}`,
  );
  return nodes;
}

export const loadCatalog = (): Record<string, Obj> => loadDir(catalogDir(), catalogProblems);

export type State = { order: Record<string, Json>; stages: Json[] };
/** The shape `checkState` needs, or null. The fields are still checked in full by `checkState`. */
export function asState(v: unknown): State | null {
  if (!isObj(v) || !isObj(v["order"]) || !Array.isArray(v["stages"])) {
    return null;
  }
  return { order: v["order"], stages: v["stages"] };
}
export const defaultState = (): State => ({
  order: Object.fromEntries(Object.entries(BASE_ORDER).map(([wf, s]) => [wf, [...s]])),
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
  for (const c of stages) {
    if (!isObj(c) || !["id", "workflow", "label", "brief"].every((k) => isText(c[k]))) {
      errs.push("each stage needs text fields id, workflow, label and brief");
      continue;
    }
    const [i, wf, label, brief] = ["id", "workflow", "label", "brief"].map((k) => txt(c[k]));
    if (!i || !STAGE_ID.test(i)) {
      errs.push(
        `'${i}' is not a stage id: use 2 to 24 lowercase letters, digits or dashes, starting with a letter`,
      );
    } else if (BUILTIN_IDS.has(i)) {
      errs.push(`${i} is a built-in stage name`);
    } else if (seen.has(i)) {
      errs.push(`${i} is used twice`);
    }
    seen.add(String(i));
    if (!wf || !(wf in BASE_ORDER)) {
      errs.push(`${i}: workflow must be build, review or prove`);
    }
    if (!label || label.length > MAX_LABEL) {
      errs.push(`${i}: label must be 1 to ${MAX_LABEL} characters`);
    }
    if ((brief ?? "").length > MAX_BRIEF) {
      errs.push(`${i}: brief must be at most ${MAX_BRIEF} characters`);
    }
    const skill = c["skill"] ?? "";
    if (skill && !(isText(skill) && missingSkills([skill]).length === 0)) {
      errs.push(
        `${i}: no skill named '${txt(skill)}' (looked in ${SKILLS_DIR}/${txt(skill)}/SKILL.md; set skills_dir in .planning/alphonse/config.json)`,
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
      .filter((x) => !known.has(x))
      .map(
        (x) =>
          `${x} is not a ${wf} stage (known: ${[...known].join(", ")}; add it under "stages" or run job pipeline propose add ${wf} ${x} AFTER)`,
      ),
  );
  errs.push(
    ...[...customIds]
      .sort()
      .filter((x) => !ids.includes(x))
      .map((x) => `${x} is defined but not placed in the ${wf} order`),
  );
  errs.push(
    ...(REQUIRED[wf] ?? [])
      .filter((x) => !ids.includes(x))
      .map((x) => `${x} cannot be removed: ${WHY_REQUIRED[x]}`),
  );
  const before = (a: string, b: string, why: string) => {
    const [pa, pb] = [ids.indexOf(a), ids.indexOf(b)];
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
  }
  return errs;
}

export function checkState(state: State): string[] {
  const errs = checkCustom(state.stages);
  const customs = state.stages.filter(isObj);
  const idOf = (c: Obj) => (isText(c["id"]) ? c["id"] : null);
  const ids = new Set(customs.map(idOf).filter((x): x is string => x !== null));
  const mine = (wf: string) =>
    new Set(
      customs
        .filter((c) => c["workflow"] === wf)
        .map(idOf)
        .filter((x): x is string => x !== null),
    );
  for (const wf of WORKFLOWS) {
    errs.push(...orderProblems(wf, state.order[wf], mine(wf)));
  }
  for (const wf of WORKFLOWS) {
    for (const x of arr(state.order[wf])) {
      if (typeof x === "string" && ids.has(x) && !mine(wf).has(x)) {
        errs.push(`${x} is in the ${wf} order but belongs to another workflow`);
      }
    }
  }
  return errs;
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
  const d = obj(data);
  const state = defaultState();
  state.stages = d["stages"] === undefined ? [] : arr(d["stages"]);
  if (d["order"] !== undefined && d["order"] !== null) {
    need(isObj(d["order"]), `${file}: order must be an object`);
    const given = obj(d["order"]);
    state.order = Object.fromEntries(
      WORKFLOWS.map((wf) => [wf, given[wf] ?? state.order[wf] ?? []]),
    );
    const build = state.order["build"];
    if (Array.isArray(build)) {
      state.order["build"] = build.filter((x) => x !== "review" && x !== "prove");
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

export const GATE_HINT = "job gate <id>: it passes the job on, or sends it back to build";
export const NODES = loadNodes();

/** Every skill the pipeline names: built-in nodes, the catalog, and custom stages. */
export function pipelineSkills(root: string): string[] {
  const stages = readState(root).stages.filter(isObj);
  return [...Object.values(NODES), ...Object.values(loadCatalog()), ...stages]
    .map((n) => txt(obj(n)["skill"]))
    .filter(Boolean);
}

/** The names that have no SKILL.md under dir, sorted. */
export function missingSkills(names: string[], dir = SKILLS_DIR): string[] {
  return [...new Set(names)]
    .filter((n) => !SKILL_NAME.test(n) || !existsSync(join(dir, n, "SKILL.md")))
    .sort();
}
export { BUILTIN_IDS, MAX_BRIEF, MAX_LABEL, WORKFLOWS };

const stageHints = (wf: string): Record<string, string> => {
  const out = Object.fromEntries(
    (BASE_ORDER[wf] ?? []).map((sid) => [sid, txt(NODES[sid]?.["hint"] ?? "")]),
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

const customHint = (c: Obj): string => {
  const skill = c["skill"] ? `${txt(c["skill"])} -> ` : "";
  return `${c["brief"] ? `${txt(c["brief"])}: ` : ""}${skill}${txt(c["id"])}.md (STATUS: READY, or STATUS: BLOCKED if you cannot go on)`;
};

/** Each workflow's transitions, hints, display order and next-stage map, from the order list. */
export function compileState(state: State): Record<string, Comp> {
  const customs = new Map(state.stages.filter(isObj).map((c) => [txt(c["id"]), c]));
  const out: Record<string, Comp> = {};
  for (const wf of WORKFLOWS) {
    const hintsBase = stageHints(wf);
    const seq = arr(state.order[wf]).map(String);
    const next: Record<string, string> = Object.fromEntries(
      seq.map((x, i) => [x, seq[i + 1] ?? "ready"]),
    );
    const transitions: Record<string, Set<string>> = {};
    const hints: Record<string, string> = {};
    const mine: Record<string, Obj> = {};
    for (const x of seq) {
      const n = next[x] ?? "ready";
      const custom = customs.get(x);
      if (custom) {
        transitions[x] = new Set([n, "needs-human"]);
        hints[x] = customHint(custom);
        mine[x] = custom;
        continue;
      }
      hints[x] = hintsBase[x] ?? "";
      if (wf !== "build") {
        transitions[x] = new Set([n, "needs-human", ...(x === "scope" ? ["rejected"] : [])]);
      } else {
        const fixed: Record<string, string[]> = {
          shape: [n, "rejected"],
          spec: [n],
          build: ["gate", "needs-human"],
          polish: ["gate", "build", "needs-human"],
        };
        transitions[x] = new Set(fixed[x] ?? [n, "build", "needs-human"]);
      }
    }
    if (wf === "build") {
      hints["gate"] = hintsBase["gate"] ?? "";
    }
    out[wf] = { transitions, hints, custom: mine, order: [...seq, "ready"], next };
  }
  return out;
}

let cache: { key: string; comp: Record<string, Comp> } | null = null;

/** The compiled pipeline. Rebuilt only when pipeline.json changes. */
export function pipeline(root: string): Record<string, Comp> {
  let key = "0:0";
  try {
    const st = statSync(pipelineFile(root));
    key = `${st.mtimeMs}:${st.size}`;
  } catch {
  }
  if (cache?.key !== key) {
    cache = { key, comp: compileState(readState(root)) };
  }
  return cache.comp;
}
