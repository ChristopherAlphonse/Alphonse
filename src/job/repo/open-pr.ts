import { existsSync, lstatSync, readFileSync, rmSync } from "node:fs";
import { appendToFile, replaceFile } from "../../lib/plain-file.ts";
import { join } from "node:path";
import { EXIT, die, need } from "../../lib/errors.ts";
import {
  OPEN_PR_REQUEST_FILE,
  PR_URL_FILE,
  audit,
  baseOf,
  jobdir,
  loadJob,
  repoOf,
} from "../state.ts";
import { type Obj, isObj } from "../../lib/value.ts";
import { hostGitArgs, hostGitEnv } from "../../lib/host-git.ts";
import type { AgentCommand } from "../sandbox.ts";
import { hookDepsMissing } from "./commit-prep.ts";
import { commitHooks, hookDepsCommand, messageAfter, pushHook, withoutHumanKey } from "./hooks.ts";
import { prContent } from "./pr-body.ts";
import { protectedHits } from "./repo.ts";

const GIT_TIMEOUT_MS = 300_000;
const FORGE_TIMEOUT_MS = 60_000;
const REASON_TAIL_CHARS = 600;
const ORIGIN_PREFIX = "origin/";
const FORGES: ReadonlySet<string> = new Set(["gh", "glab"]);
const INTEGRATION_BRANCHES = new Set(["main", "master"]);
const URL_IN_OUTPUT = /https?:\/\/\S+/g;
const HOST_OF_REMOTE = /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?(?<host>[^/:]+)/i;

export type PrState = "open" | "draft" | "merged" | "closed";
export type Cli = "gh" | "glab";
export type Ran = { code: number; stdout: string; stderr: string };
type Env = Record<string, string | undefined>;
type Extra = { stdin?: string; env?: Env };
export type Run = (argv: string[], cwd: string, extra?: Extra) => Promise<Ran>;
type Found = { id: string; url: string; state: PrState };

const tailOf = (text: string): string => text.trim().slice(-REASON_TAIL_CHARS);
const failure = (ran: Ran): string => tailOf(`${ran.stdout}\n${ran.stderr}`);

export const realRun: Run = async (argv, cwd, { stdin, env: given } = {}) => {
  const [program = "", ...args] = argv;
  const isHostProgram = program === "git" || FORGES.has(program);
  const env = isHostProgram ? hostGitEnv(cwd) : (given ?? withoutHumanKey());
  const command = program === "git" ? [program, ...hostGitArgs(args, cwd, env)] : argv;
  const proc = Bun.spawn(command, {
    cwd,
    env,
    stdin: stdin === undefined ? "ignore" : new Blob([stdin]),
    stdout: "pipe",
    stderr: "pipe",
    timeout: FORGES.has(program) ? FORGE_TIMEOUT_MS : GIT_TIMEOUT_MS,
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, stdout, stderr };
};

export function forgeOf(remote: string): Cli {
  const host = HOST_OF_REMOTE.exec(remote.trim())?.groups?.["host"]?.toLowerCase() ?? "";
  if (host.includes("github")) {
    return "gh";
  }
  if (host.includes("gitlab")) {
    return "glab";
  }
  return die(`cannot open a PR/MR: ${host || remote.trim()} is neither GitHub nor GitLab`);
}

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const record = (value: unknown): Obj => (isObj(value) ? value : {});

async function defaultBranch(cli: Cli, run: Run, cwd: string): Promise<string> {
  const view =
    cli === "gh"
      ? await run(["gh", "repo", "view", "--json", "defaultBranchRef"], cwd)
      : await run(["glab", "repo", "view", "-F", "json"], cwd);
  const json = record(parseJson(view.stdout));
  const fromForge =
    cli === "gh" ? record(json["defaultBranchRef"])["name"] : json["default_branch"];
  if (view.code === EXIT.ok && typeof fromForge === "string" && fromForge) {
    return fromForge;
  }
  const head = await run(
    ["git", "symbolic-ref", "--short", `refs/remotes/${ORIGIN_PREFIX}HEAD`],
    cwd,
  );
  const name = head.stdout.trim().replace(ORIGIN_PREFIX, "");
  need(head.code === EXIT.ok && name, "cannot tell the default branch of the remote");
  return name;
}

const GH_STATES: Record<string, PrState> = { OPEN: "open", MERGED: "merged", CLOSED: "closed" };
const GLAB_STATES: Record<string, PrState> = {
  opened: "open",
  merged: "merged",
  closed: "closed",
  locked: "closed",
};

function toFound(cli: Cli, raw: unknown): Found | null {
  const item = record(raw);
  const url = cli === "gh" ? item["url"] : item["web_url"];
  const id = cli === "gh" ? item["number"] : item["iid"];
  const rawState = item["state"];
  const state =
    typeof rawState === "string" ? (cli === "gh" ? GH_STATES : GLAB_STATES)[rawState] : undefined;
  if (typeof url !== "string" || (typeof id !== "number" && typeof id !== "string") || !state) {
    return null;
  }
  const isDraft = item["isDraft"] === true || item["draft"] === true;
  return { id: `${id}`, url, state: state === "open" && isDraft ? "draft" : state };
}

async function lookup(cli: Cli, run: Run, cwd: string, branch: string): Promise<Found | null> {
  const listed =
    cli === "gh"
      ? await run(
          [
            "gh",
            "pr",
            "list",
            "--state",
            "all",
            "--head",
            branch,
            "--json",
            "number,url,state,isDraft",
          ],
          cwd,
        )
      : await run(["glab", "mr", "list", "--source-branch", branch, "--all", "-F", "json"], cwd);
  need(listed.code === EXIT.ok, `could not look up an existing PR/MR: ${failure(listed)}`);
  const parsed = parseJson(listed.stdout);
  const all = (Array.isArray(parsed) ? parsed : []).map((raw) => toFound(cli, raw));
  const found = all.filter((entry): entry is Found => entry !== null);
  return (
    found.find((entry) => entry.state === "open" || entry.state === "draft") ?? found[0] ?? null
  );
}

async function createOrEdit(
  cli: Cli,
  run: Run,
  cwd: string,
  args: {
    branch: string;
    base: string;
    title: string;
    body: string;
    draft: boolean;
    existing: Found | null;
  },
): Promise<Found> {
  const { branch, base, title, body, draft, existing } = args;
  if (existing && existing.state !== "open" && existing.state !== "draft") {
    return existing;
  }
  if (existing) {
    const edit =
      cli === "gh"
        ? ["gh", "pr", "edit", existing.id, "--title", title, "--body-file", "-"]
        : ["glab", "mr", "update", existing.id, "--title", title, "--description-file", "-"];
    const done = await run(edit, cwd, { stdin: body });
    need(done.code === EXIT.ok, `could not update the PR/MR: ${failure(done)}`);
    return existing;
  }
  const create =
    cli === "gh"
      ? [
          "gh",
          "pr",
          "create",
          "--base",
          base,
          "--head",
          branch,
          "--title",
          title,
          "--body-file",
          "-",
        ]
      : [
          "glab",
          "mr",
          "create",
          "--source-branch",
          branch,
          "--target-branch",
          base,
          "--title",
          title,
          "--description-file",
          "-",
          "--yes",
          "--push=false",
        ];
  const done = await run(draft ? [...create, "--draft"] : create, cwd, { stdin: body });
  need(done.code === EXIT.ok, `could not create the PR/MR: ${failure(done)}`);
  const url = `${done.stdout}\n${done.stderr}`.match(URL_IN_OUTPUT)?.at(-1);
  need(url, `the PR/MR was created but no link came back: ${failure(done)}`);
  return { id: "", url, state: draft ? "draft" : "open" };
}

const runSandboxed = (run: Run, { argv, env }: AgentCommand, cwd: string): Promise<Ran> =>
  run(argv, cwd, { env });

type Push = { cwd: string; jid: string; branch: string; title: string; remoteUrl: string };

async function commitAndPush(
  run: Run,
  { cwd, jid, branch, title, remoteUrl }: Push,
): Promise<void> {
  const dirty = await run(["git", "status", "--porcelain"], cwd);
  need(dirty.code === EXIT.ok, `git status failed: ${failure(dirty)}`);
  if (dirty.stdout.trim()) {
    if (hookDepsMissing(cwd)) {
      const installed = await runSandboxed(run, hookDepsCommand(jid), cwd);
      need(
        installed.code === EXIT.ok,
        `the commit hook needs node_modules and bun install failed: ${failure(installed)}`,
      );
    }
    const added = await run(["git", "add", "-A"], cwd);
    need(added.code === EXIT.ok, `git add failed: ${failure(added)}`);
    const hooks = commitHooks(cwd, jid, title);
    if (hooks) {
      const checked = await runSandboxed(run, hooks.command, cwd);
      need(checked.code === EXIT.ok, `a commit hook refused: ${failure(checked)}`);
    }
    const message = hooks ? messageAfter(hooks) : title;
    const committed = await run(["git", "commit", "-m", message], cwd);
    need(committed.code === EXIT.ok, `git commit refused: ${failure(committed)}`);
  }
  const beforePush = pushHook(cwd, jid, branch, remoteUrl);
  if (beforePush) {
    const checked = await runSandboxed(run, beforePush, cwd);
    need(checked.code === EXIT.ok, `the pre-push hook refused: ${failure(checked)}`);
  }
  const pushed = await run(["git", "push", "-u", "origin", branch], cwd);
  need(pushed.code === EXIT.ok, `git push rejected: ${failure(pushed)}`);
}

export type Opened = { url: string; state: PrState };

export async function openPr(jid: string, run: Run = realRun): Promise<Opened> {
  const job = loadJob(jid);
  need(!job.review, `${jid} is a review job`);
  const dir = jobdir(jid);
  const bodyFile = join(dir, "pr-body.md");
  const isPlainFile = lstatSync(bodyFile, { throwIfNoEntry: false })?.isFile();
  need(isPlainFile, "pr-body.md missing");
  const { title, body } = prContent(readFileSync(bodyFile, "utf8"));
  const branch = job.branch;
  need(branch, "the job has no branch");
  const repo = repoOf(job);
  const cwd = job.worktree && existsSync(job.worktree) ? job.worktree : repo;
  const remote = await run(["git", "remote", "get-url", "origin"], cwd);
  need(remote.code === EXIT.ok, `no origin remote: ${failure(remote)}`);
  const cli = forgeOf(remote.stdout);
  const base = await defaultBranch(cli, run, cwd);
  need(branch !== base && !INTEGRATION_BRANCHES.has(branch), `${branch} is the default branch`);
  const hits = protectedHits(cwd, baseOf(job));
  need(!hits.length, `protected paths touched: ${hits.join(", ")}`);
  await commitAndPush(run, { cwd, jid, branch, title, remoteUrl: remote.stdout.trim() });
  const head = await run(["git", "rev-parse", `refs/heads/${branch}`], repo);
  need(head.stdout.trim() !== baseOf(job), "nothing is committed on the job branch yet");
  const existing = await lookup(cli, run, cwd, branch);
  const gate = existsSync(join(dir, `round-${job.round}`, "checks.md"))
    ? readFileSync(join(dir, `round-${job.round}`, "checks.md"), "utf8")
    : "";
  const draft = !/^GATE:\s*PASS\b/m.test(gate);
  const made = await createOrEdit(cli, run, cwd, { branch, base, title, body, draft, existing });
  replaceFile(join(dir, PR_URL_FILE), `${made.url}\n${made.state}\n`);
  rmSync(join(dir, OPEN_PR_REQUEST_FILE), { force: true });
  audit("open-pr", jid, made.url);
  return { url: made.url, state: made.state };
}

export const prLink = (jid: string): { url: string; state: string } | null => {
  const file = join(jobdir(jid), PR_URL_FILE);
  if (!existsSync(file)) {
    return null;
  }
  const [url = "", state = ""] = readFileSync(file, "utf8").split("\n");
  return url ? { url, state } : null;
};

export async function openPrRecorded(jid: string, run: Run = realRun): Promise<Opened | null> {
  const requestFile = join(jobdir(jid), OPEN_PR_REQUEST_FILE);
  try {
    return await openPr(jid, run);
  } catch (error) {
    const why = tailOf(error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ");
    audit("open-pr", jid, `left for a session: ${why}`);
    appendToFile(requestFile, `${why}\n`);
    return null;
  }
}
