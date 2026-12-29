import { existsSync, mkdirSync, rmSync } from "node:fs";
import { need } from "../../lib/errors.ts";
import { pipeline } from "../pipeline/pipeline.ts";
import { QUICK, compOf } from "../logic/workflow.ts";
import {
  detectStackFiles,
  makeWorktree,
  prepareTicketBranch,
  resolveAudit,
  resolveRepo,
  resolveReview,
  reviewFiles,
} from "../repo/repo.ts";
import { type Job, ROOT, audit, baseReviewers, config, jobdir, now, saveJob } from "../state.ts";
import { announceBoard, serialized } from "./shared.ts";

const REVIEW_OPTS = ["--review", "BASE", "HEAD"].length;

const ROUTE_FLAGS = new Map<string, "quick" | "full">([
  ["--quick", "quick"],
  ["--full", "full"],
]);

const CREATE_USAGE =
  "usage: create <id> <title> [--repo DIR] [--quick | --full | --review BASE HEAD | --investigate | --prove | --security [REF]]";

type CreateKind =
  | { kind: "build"; route: "quick" | "lean" | "full" }
  | { kind: "prove" }
  | { kind: "investigate" }
  | { kind: "security"; ref: string }
  | { kind: "review"; base: string; head: string };

interface CreateArgs {
  repo: string | null;
  plan: CreateKind;
}

function firstStage(order: string[] | undefined, fallback: string): string {
  const [first = fallback] = order ?? [];
  return first;
}

function parseCreateArgs(given: string[]): CreateArgs {
  let opts = [...given];
  let repo: string | null = null;
  const lastOpt = opts.at(-1);
  const route = ROUTE_FLAGS.get(lastOpt ?? "");
  if (route) {
    opts.pop();
  }
  const onlyOpt = opts.length === 1 ? opts.join() : undefined;
  const [flag, repoDir, ...afterRepo] = opts;
  if (flag === "--repo") {
    need(repoDir !== undefined, CREATE_USAGE);
    repo = resolveRepo(repoDir);
    opts = afterRepo;
  }
  if (!opts.length) {
    return { repo, plan: { kind: "build", route: route ?? "lean" } };
  }
  need(!route, "--quick and --full are for a build job, not a review or prove job");
  if (onlyOpt === "--investigate") {
    return { repo, plan: { kind: "investigate" } };
  }
  if (onlyOpt === "--prove") {
    return { repo, plan: { kind: "prove" } };
  }
  const [securityFlag, ref = "HEAD", ...extra] = opts;
  if (securityFlag === "--security") {
    need(!extra.length, CREATE_USAGE);
    return { repo, plan: { kind: "security", ref } };
  }
  const [reviewFlag, base = "", head = ""] = opts;
  need(opts.length === REVIEW_OPTS && reviewFlag === "--review", CREATE_USAGE);
  return { repo, plan: { kind: "review", base, head } };
}

function newJob(jid: string, title: string, repo: string | null, prove: boolean): Job {
  return {
    id: jid,
    title,
    stage: firstStage(pipeline(ROOT)[prove ? "prove" : "build"]?.order, "shape"),
    round: 0,
    round_limit: config().max_rounds,
    reviewers: baseReviewers({}),
    polished: false,
    approvals: {},
    progress: [0, 0],
    stack: [],
    branch: null,
    worktree: null,
    commit: null,
    tip: null,
    started: now(),
    ended: null,
    note: "",
    repo,
  };
}

function attachReview(job: Job, review: NonNullable<Job["review"]>, dir: string): void {
  job.round = 1;
  job.review = review;
  job.reviewers = baseReviewers(job);
  job.stage = firstStage(compOf(job).order, "scope");
  try {
    job.stack = detectStackFiles(reviewFiles(job));
    if (review.mode !== "investigate") {
      makeWorktree(job);
    }
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

function reviewOf(plan: CreateKind, repo: string | null): Job["review"] | null {
  if (plan.kind === "investigate") {
    return { mode: "investigate", base_ref: "", head_ref: "", base: "", head: "" };
  }
  if (plan.kind === "security") {
    return resolveAudit(plan.ref, repo ?? ROOT);
  }
  return plan.kind === "review" ? resolveReview(plan.base, plan.head, repo ?? ROOT) : null;
}

function auditCreate(plan: CreateKind, job: Job): void {
  const review = job.review;
  if (plan.kind === "prove") {
    audit("create-prove", job.id, job.title);
  } else if (plan.kind === "investigate") {
    audit("create-review", job.id, "investigation");
  } else if (plan.kind === "security") {
    audit("create-security", job.id, review?.head ?? "");
  } else if (review) {
    audit("create-review", job.id, `${review.base_ref}..${review.head_ref}`);
  } else {
    audit("create", job.id, job.title);
  }
}

export function cmdCreate(jid: string, title: string, ...given: string[]): void {
  serialized(() => {
    const { repo, plan } = parseCreateArgs(given);
    const review = reviewOf(plan, repo);
    const dir = jobdir(jid);
    need(!existsSync(dir), `${jid} exists`);
    mkdirSync(dir, { recursive: true });
    const job = newJob(jid, title, repo, plan.kind === "prove");
    if (plan.kind === "prove") {
      job.prove = true;
    } else if (plan.kind === "build" && plan.route === "quick") {
      job.route = "quick";
      job.stage = firstStage(QUICK, "spec");
    } else if (plan.kind === "build" && plan.route === "lean") {
      // shape and spec overlap, so a build starts at spec with the shape decisions at the top; --full keeps shape.
      job.route = "lean";
      job.stage = firstStage(compOf(job).order, "spec");
    }
    if (review) {
      attachReview(job, review, dir);
    }
    if (plan.kind === "build") {
      prepareTicketBranch(job, repo ?? ROOT);
    }
    saveJob(job);
    auditCreate(plan, job);
    audit("start", jid, job.stage);
    console.log(jid);
    announceBoard();
  });
}
