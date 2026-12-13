import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, STATE, audit } from "../../job/state.ts";
import { ENGINES, enabledEngines } from "./registry.ts";
import { runAgent } from "./run.ts";
import { tail } from "./types.ts";

const POST_TIMEOUT_NOTE = "the posting agent did not finish";
const POST_TOOLS =
  "execute_bash,fs_read,@gitlab/get_merge_request,@gitlab/list_merge_requests,@gitlab/save_merge_request_review";
const posting = new Set<string>();

const postPrompt = (jid: string): string =>
  `Post the review comments of alphonse job ${jid}. The project is ${ROOT}; the job folder is .planning/alphonse/jobs/${jid}/. ` +
  "Read comments.md and job.json there (review.head_ref, review.base_ref, title). Find the one open merge request in this repo's GitLab project (see `git remote get-url origin`) whose source branch is review.head_ref, using the gitlab get_merge_request and list_merge_requests tools. " +
  "If none or more than one matches, post nothing and say why. Read the MR's existing discussions and skip any comment that is already posted. " +
  "Post the rest once, as one review, with the gitlab save_merge_request_review tool and method submit_review: one inline comment per `file:line` block (new_line), no approval. " +
  `Then write .planning/alphonse/jobs/${jid}/posted.md with a Markdown link to each posted note. Never approve, merge, push or edit code, and never post twice.`;

/** The Post comments click: a kiro run trusted for the posting tool and nothing else on GitLab. Without kiro, or on failure, the request stays and JOB queue shows it as a post row for a session. */
export async function postByAgent(jid: string): Promise<void> {
  const dir = join(STATE, "jobs", jid);
  const fail = (why: string): void => {
    audit("post-comments", jid, `left for a session: ${why}`);
    writeFileSync(
      join(dir, "post-requested.md"),
      `${readFileSync(join(dir, "post-requested.md"), "utf8")}${why}\n`,
    );
  };
  if (posting.has(jid)) {
    return;
  }
  posting.add(jid);
  try {
    const exe = enabledEngines().includes("kiro") ? Bun.which(ENGINES["kiro"] ?? "") : null;
    if (!exe) {
      fail("posting by agent needs kiro enabled in config.json and on PATH");
      return;
    }
    const done = await runAgent(
      { source: "post", harness: "kiro", job: jid },
      [exe, "chat", "--v3", "--no-interactive", `--trust-tools=${POST_TOOLS}`, postPrompt(jid)],
      null,
      { ...process.env, ALPHONSE_ROOT: ROOT },
    );
    if (existsSync(join(dir, "posted.md"))) {
      audit("post-comments", jid, "posted");
    } else {
      fail(`${POST_TIMEOUT_NOTE}: ${tail((done.err || done.out).trim())}`);
    }
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  } finally {
    posting.delete(jid);
  }
}
