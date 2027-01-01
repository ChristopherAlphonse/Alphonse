# Detailed findings: agent context and cost

This file is for whoever makes the fixes. It holds the evidence, fix steps and checks behind the [short report](context-and-cost-2026-12-31.md), which also lists the decisions still open. It draws on the code and on 20 priced passes from three projects, called A, B and C here.

31 December 2026. Alphonse v1.54.1, commit `e217779`. The audit changed no code, configuration, prompt or database.

Four terms come up throughout:

- **Pass:** one agent process running one stage of a job.
- **Context:** everything the model reads on a request, measured in tokens.
- **Peak context:** the largest request in a pass.
- **Compaction:** the CLI replaces a long context with a summary so that work can continue. Detail is lost each time.

## Problems at a glance

The audit found 15 problems: 3 high priority, 7 medium and 5 low. None are critical. "Confirmed" means the code or the logs show it. "Opportunity" means nothing is broken, but it could cost less.

| Problem                                                                                                                 | Priority | Status                             |
| ----------------------------------------------------------------------------------------------------------------------- | -------- | ---------------------------------- |
| [Claude agents compact at unpredictable points](#claude-agents-compact-at-unpredictable-points)                         | High     | Confirmed                          |
| [Run records are missing key figures](#run-records-are-missing-key-figures)                                             | High     | Confirmed                          |
| [Board chat overestimates its own size](#board-chat-overestimates-its-own-size)                                         | High     | Confirmed in code, impact inferred |
| [A retried stage is not told why it was held](#a-retried-stage-is-not-told-why-it-was-held)                             | Medium   | Confirmed                          |
| [Claude stage agents see a summary of every open job](#claude-stage-agents-see-a-summary-of-every-open-job)             | Medium   | Confirmed, effect suspected        |
| [Kiro and OpenCode chat resend the instructions every turn](#kiro-and-opencode-chat-resend-the-instructions-every-turn) | Medium   | Confirmed in code, not measured    |
| [All Kiro chats in a project share one conversation](#all-kiro-chats-in-a-project-share-one-conversation)               | Medium   | Confirmed in code                  |
| [Eval spending is not added up](#eval-spending-is-not-added-up)                                                         | Medium   | Confirmed, amount estimated        |
| [Stages reread the same content](#stages-reread-the-same-content)                                                       | Medium   | Opportunity                        |
| [Every pass loads a skill list it rarely uses](#every-pass-loads-a-skill-list-it-rarely-uses)                           | Medium   | Opportunity                        |
| [The loop sleeps even after progress](#the-loop-sleeps-even-after-progress)                                             | Low      | Confirmed                          |
| [The permission check uses the default model](#the-permission-check-uses-the-default-model)                             | Low      | Confirmed                          |
| [Stages share little cached text](#stages-share-little-cached-text)                                                     | Low      | Confirmed, no change needed        |
| [The loop prints nothing until its first stage ends](#the-loop-prints-nothing-until-its-first-stage-ends)               | Low      | Confirmed                          |
| [The setup hook fails inside a sandboxed pass](#the-setup-hook-fails-inside-a-sandboxed-pass)                           | Low      | Confirmed                          |

## How Alphonse works today

### What happens in a run

Only two steps call a model: the stage itself, and a permission check that runs once per CLI version.

| Step                                                                                                        | Code                                 | Calls a model?   |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------ | ---------------- |
| The loop wakes, every 15 s by default                                                                       | `src/tick/run/loop.ts` `cmdLoop`     | No               |
| It reads the queue                                                                                          | `src/tick/run/drive.ts` `driveRows`  | No               |
| It checks permissions, once per CLI version                                                                 | `src/tick/run/probe.ts` `probeCli`   | Yes, about $0.18 |
| It runs one stage in a new process                                                                          | `src/tick/run/agent.ts` `runAgent`   | Yes              |
| It advances the job                                                                                         | `job advance <id> auto`              | No               |
| It runs the gate, the automated checks on the work                                                          | `src/job/commands/gate.ts`           | No               |
| It holds a job after two passes without change, or after one if a finished first-round build did not report | `src/tick/run/drive.ts` `trackStall` | No               |

### What an agent reads

Most sources have a limit and a clear owner. The last column names the problem where one does not.

| Source                          | Where it lives                                      | Limit today                                  | Assessment                                |
| ------------------------------- | --------------------------------------------------- | -------------------------------------------- | ----------------------------------------- |
| Instructions                    | Generated stage agents (`src/tick/files/agents.ts`) | None; 13,591 characters for `audit-payments` | Good                                      |
| Job state                       | `job.json`                                          | Structured                                   | Good, one source of truth                 |
| Stage results                   | `spec.md`, `verified.md` and similar                | None                                         | Good, but later stages reread whole files |
| Handoff, a summary of open jobs | `src/job/commands/handoff.ts`                       | 4,000 characters                             | Bounded, but reaches the wrong agents     |
| Repair brief                    | `src/job/logic/repair.ts`                           | 24,000-character diff                        | Good                                      |
| Blockers from the last review   | `src/job/logic/hint.ts` `reReviewHint`              | 600 characters                               | Good                                      |
| Skill list                      | Added by Claude Code                                | 19,496 to 24,248 characters seen             | Used in 5 of 23 runs                      |
| Chat history                    | CLI session                                         | `compact_at` × `compact_window`              | Counted wrongly                           |

### What to keep

These parts work well and should stay as they are:

- One new context per stage. In project A’s nine-stage audit, every stage started at 19,800 to 20,500 tokens, whether it ran first or last.
- State in files, not in conversation.
- One agent at a time per project, with the two-pass stall limit and the round limit.
- The gate, which checks work without a model.
- The 5-minute cache lifetime on Claude passes (#219). Within a pass, cache writes equalled peak context, so nothing was rebuilt.
- Stage agents (#213). Starting context fell from about 38,500 to about 20,000 tokens.

### What the recorded passes cost

The average pass cost $1.16. The project B build alone was 29% of all spending.

The figures come from run logs in `.planning/alphonse/runs/` for project B (14 December), project A (29 December) and project C (29 December), plus Claude Code transcripts. Costs are the CLI’s own figures. Recomputing them from list prices gave the same totals.

| Measure                           | Value                                          |
| --------------------------------- | ---------------------------------------------- |
| Priced stage passes               | 20, plus 1 interrupted                         |
| Average cost per pass             | $1.16                                          |
| Average peak context (main agent) | about 118,000 tokens                           |
| Average uncached input            | 8,635 tokens                                   |
| Average cache read / write        | 1,971,908 / 145,160 tokens                     |
| Average output                    | 28,650 tokens                                  |
| Average requests / duration       | 21 / 159 s                                     |
| Cost per completed job            | $13.63 (one build), $8.15 (one security audit) |
| Unnecessary passes seen           | 1 of 20 ($0.506)                               |
| Compactions                       | 1 in main agents, 14 in Explore subagents      |
| Context growth between passes     | None; each starts again at about 20,000        |

Token averages include subagents. The `threat-map` stage pulls them up, because it ran seven.

The three largest costs were the project B build (29%), the project A disprove stage (12%) and the project B spec (8%):

| Job       | Stage                                   | Model      | Requests | Peak context      | Cost       |
| --------- | --------------------------------------- | ---------- | -------- | ----------------- | ---------- |
| Project B | spec                                    | Opus 5.5   | 26       | 132,669           | $1.927     |
|           | **build**                               | Opus 5.5   | 128      | 190,357           | **$6.607** |
|           | build-review                            | Opus 5.5   | 29       | 115,581           | $1.493     |
|           | build, round 2                          | Opus 5.5   | 30       | 69,290            | $0.955     |
|           | build, repeated                         | Opus 5.5   | 14       | 59,244            | $0.506     |
|           | build-review, polish, commit-push, ship | Opus 5.5   | 53       | not listed        | $2.141     |
| Project A | threat-map                              | Sonnet 5.6 | 11       | 100,967           | $0.718     |
|           | audit-access                            | Sonnet 5.6 | 23       | 246,264           | $1.269     |
|           | audit-payments                          | Sonnet 5.6 | 9        | 149,701           | $0.630     |
|           | audit-input                             | Sonnet 5.6 | 20       | 175,919           | $0.928     |
|           | audit-infra                             | Sonnet 5.6 | 15       | 149,439           | $0.721     |
|           | audit-ai-files                          | Sonnet 5.6 | 13       | 100,679           | $0.454     |
|           | **disprove**                            | Opus 5.6   | 16       | 296,496           | **$2.694** |
|           | remediate                               | Sonnet 5.6 | 7        | 87,692            | $0.365     |
|           | audit-report                            | Sonnet 5.6 | 7        | 86,739            | $0.369     |
| Project C | spec, two jobs                          | Opus 5.6   | 16       | 92,859 and 70,154 | $1.333     |

Evals are a separate cost. At list prices, 257 local eval transcripts add about $34, more than all recorded passes together.

### Limits of these figures

Treat the figures as a starting point, not as the cost of Alphonse today:

- They cover 20 passes from three projects, all on Claude.
- There were no Kiro or OpenCode runs to measure. Problems with those two come from reading the code.
- The project B build ran before stage agents, the 5-minute cache and the move to Haiku.
- The security audit has since gained `audit-logic`, `audit-hardening`, `trace-flows`, `challenge`, `follow-up`, `investigate` and `attack-test`. Three of those use the large model tier, so it probably costs more now.

## High priority problems

### Claude agents compact at unpredictable points

Alphonse tells Claude Code to compact at 50%, but never says 50% of what. The answer depends on the model and on each person’s own Claude Code settings.

**Evidence.** `claude()` in `src/tick/run/compaction.ts` sets only `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE`. Claude Code applies that percentage to its auto-compact window, which Alphonse never sets. With no window set, the [environment variable reference](https://code.claude.com/docs/en/env-vars) says the override moves the default window to 1M on current models.

On the test machine, personal settings gave Opus 5.5 a window of 400,000 and Haiku 5.5 a window of 100,000. They set none for Opus 5.6 or Sonnet 5.6. The results differed widely:

| Agent                                        | Window in effect | Observed                                                        |
| -------------------------------------------- | ---------------- | --------------------------------------------------------------- |
| Haiku Explore subagents (project A)          | 100,000          | 8 of 8 compacted, 14 times in total, at 39,437 to 44,950 tokens |
| Haiku `alphonse-review` (evals, 29 December) | 100,000          | 6 of 6 compacted, at 41,942 to 46,655 tokens                    |
| Opus 5.5 build (project B)                   | 400,000          | Compacted once, at 196,846 tokens                               |
| Opus 5.6 disprove (project A)                | 1M               | Reached 296,496 tokens without compacting                       |

These points fit the formula `(window − about 20,000) × 50%`. That formula is inferred, not documented. By the same formula, Opus 5.6 and Sonnet 5.6 would compact at an estimated 490,000 tokens.

**Why it matters**

- **Reliability:** every audit stage starts from `threat-map.md`, which was built by subagents that had each lost their working context at least once. No lost finding has been proven.
- **Haiku builds:** these will probably compact repeatedly. A Haiku agent starts at 6,000 to 20,000 tokens, so a build has about 20,000 tokens of working room. The Opus build peaked at 190,357. No Haiku build has been recorded, so this is suspected.
- **Time:** the 14 compactions took 322 s of agent time. Some ran in parallel, so the real delay was shorter.
- **Cost:** small. The seven `threat-map` subagents cost $0.195 together.

**Fix.** Set the window explicitly for every Claude pass, by model tier:

1. In `compaction.ts`, give the adapter the pass’s model tier, and also set `CLAUDE_CODE_AUTO_COMPACT_WINDOW`.
2. Start with these values at `compact_at: 50`:

   | Tier          | Window  | Estimated compaction point | Reason                                                                                 |
   | ------------- | ------- | -------------------------- | -------------------------------------------------------------------------------------- |
   | small (Haiku) | 200,000 | about 90,000               | Stays under 100,000 tokens, where Haiku 5.5 input goes from $0.10 to $0.50 per million |
   | mid, large    | 640,000 | about 310,000              | Above every recorded peak, so nothing that works today starts compacting               |

3. Add `autoCompactWindow: 200000` to the Explore agent in `claudeStageFiles()` (`src/tick/files/agents.ts`), because a subagent shares its parent’s environment. The Claude Code docs say this field lowers the window for one subagent. Confirm that it still applies when the variable is set.
4. Remove any inherited `CLAUDE_CODE_AUTO_COMPACT_WINDOW` in `passEnv`, as is already done for the percentage.
5. Use a new setting name, such as `stage_compact_window`. `compact_window` already controls board chat.
6. Kiro and OpenCode take a percentage of the model’s real window. Update the table that compares all three CLIs in `docs/harnesses.md`, and correct the `compact_at` row in `docs/config-reference.md`.

Do not use 200,000 for every model. Ten of the 20 recorded passes peaked above 100,000 tokens and would start compacting.

**Risk.** Larger Haiku contexts cost more per request. At Haiku prices this is small, but measure it.

**How to check it.** Add a unit test that each tier produces the expected variables on all three CLIs. Then rerun one `threat-map` and expect no subagent compactions below 80,000 tokens.

### Run records are missing key figures

Alphonse saves enough to total the cost of a job, and little else. Basic questions about context and cost cannot be answered from its own records.

**Evidence.** `settleRuns` in `src/job/runs.ts` adds cache writes to input, saves them as one number, and skips any run without a job. The `usage` table in `src/job/sessions.ts` has nine columns: run, job, stage, model, input, cached, output, credits and cost.

These figures are not saved:

- cache writes, request count, starting context and peak context
- compactions, which `runs.ts` already counts for the board
- CLI used, duration, exit status and outcome
- subagent usage
- any permission check

An interrupted pass is saved only when `job cost` or log cleanup next runs. Nothing marks it as interrupted, and on Claude it has no cost. Logs are also pruned to 200 runs.

**Why it matters.** The compaction problem was visible only in Claude Code’s private transcripts. No trend, regression or saving can be proven today.

**Fix.** Widen the table, and keep `settleRuns` as the only code that writes to it:

1. Add columns that may be empty: `harness`, `source`, `cache_write`, `requests`, `first_context`, `peak_context`, `compactions`, `sub_compactions`, `sub_cost`, `duration_ms`, `exit`, `outcome`.
2. Use `ALTER TABLE … ADD COLUMN` when a column is missing. Leave old rows empty, and never estimate them.
3. Store `input` without cache writes from now on. Mark old rows, because their `input` has the merged meaning.
4. Save runs without a job using `source` (`probe`, `chat`) and an empty job. Keep them out of job totals.
5. Save interrupted runs with `outcome: interrupted`, the tokens seen so far and an empty cost.
6. Use one row shape for all CLIs. Kiro reports credits, not tokens, so its token columns stay empty.
7. Check whether subagent compactions appear in the run stream. If not, count them with a `PreCompact` hook or leave the column empty. `mergeClaudeSubagents` in `runs.ts` already opens Claude Code’s private subagent transcripts, but passes on only assistant and user events. Do not extend that dependency to compactions.

**Risk.** `input` changes meaning for the code that reads it. Check `src/job/logic/snapshot.ts` and the dashboard run pane.

**How to check it.** Replay the 21 recorded passes. Expect 20 costs that match the CLI to the cent, and one `interrupted` row.

### Board chat overestimates its own size

Board chat adds up every request in a turn and treats the total as the size of the conversation. Each request rereads the same history, so that history is counted several times.

**Evidence.** `parse` in `src/board/engines/claude.ts` adds all four usage counts from the `result` event, which covers the whole turn. `src/board/engines/opencode.ts` adds up every `step_finish` the same way. The real Claude parser, run on 10 project A logs, gave 2.9 to 16.1 times the true size. One three-request permission check gave 95,638 against a real 32,905.

**Why it matters.** `ask()` in `src/board/engines/ask.ts` compacts at 100,000 of these tokens. A turn with about four requests at 30,000 tokens is enough to trigger it. The chat is then cut to a 6,000-character summary and loses detail, and the context gauge can pass 100%. There were no chat runs in the logs, so how often this happens is unknown.

**Fix.** Use only the last request made by the main agent. For Claude, take usage from the last `assistant` event without a `parent_tool_use_id`. For OpenCode, keep the last main-session `step_finish` instead of a sum. Kiro reports no tokens, so its chat size stays an estimate.

**Risk.** Chats will grow larger before they compact. That is the documented intent.

**How to check it.** Add a fixture with several requests to `src/board/engines/test/drivers.test.ts`. The reported size must equal the last request’s size.

## Medium priority problems

### A retried stage is not told why it was held

When a stage cannot advance, the loop knows the reason and the next agent does not. The next agent gets the same instructions and can fail the same way.

**Evidence.** In `src/tick/run/drive.ts`, `runStage` captures the refusal from `job advance`, but uses it only for the log line and the stall record. `hintParts` in `src/job/logic/hint.ts`, which builds the brief an agent receives, has no field for it. In project B, a build finished its edits but could not report its status. The next pass got the same brief, made no edits, and cost $0.506 and 49 s.

That build failed because it ran `job` from a worktree, which #210 fixed. The missing feedback remains.

**Why it matters.** It wasted one pass in 20. A second failure for the same unexplained reason puts the job on hold.

**Fix.** Add the last refusal to the job part of the brief, in `hintParts().job`, after the shared prefix. All three CLIs use this path.

- **Content:** the engine’s refusal text only, not the agent’s closing message. One line, 300 characters at most.
- **Storage:** a small file in the job folder, holding the stage, the reason and the `job.json` hash, like `src/job/logic/stall.ts`. Only the loop writes it.
- **Expiry:** each refusal overwrites the last. Ignore the file once the `job.json` hash changes.

**Risk.** Low. This changes what an agent sees, so `AGENTS.md` requires an eval case.

**How to check it.** In `drive.test.ts`, refuse once and check that the second brief holds the reason. Advance the job, and check that the reason is gone.

### Claude stage agents see a summary of every open job

Alphonse prints a summary of open jobs, the handoff, at the start of every Claude session. It is meant for a person’s session, but stage agents get it too.

**Evidence.** `claudeHooks` in `src/tick/files/policy-files.ts` runs `job handoff` at every `SessionStart`, and cannot tell a person’s session from a loop pass. The text was about 300 characters in project A, 600 in project B and 1,044 in project C. In project C, two of three spec passes opened other jobs’ files, with results of 19,241 and 20,549 characters.

**Why it matters.** Stage agents learn about unrelated jobs and may spend context on them. Nothing proves that the handoff caused those reads, and they may have been useful. The direct token cost is small.

**Fix.** Print the handoff only in orchestrator sessions. Set `ALPHONSE_STAGE=<stage>` in `runAgent`, and make `job handoff` print nothing when it is set. The sandbox already passes changed variables through (`passedOn` in `src/job/sbx.ts`).

Check the OpenCode plugin (`src/tick/files/opencode-plugin.ts`) as well, because it adds the handoff to both context and compaction. Kiro already limits the handoff to its orchestrator agent.

**Risk.** A spec pass may no longer notice an overlapping job. If that matters, give spec a deliberate one-line list of open jobs.

**How to check it.** Run one pass on each CLI with two open jobs. The other job’s ID must not appear in the starting context.

### Kiro and OpenCode chat resend the instructions every turn

On these two CLIs, every chat message carries the full instructions again. Each copy stays in the conversation history.

**Evidence.** `src/board/engines/kiro.ts` and `opencode.ts` build each prompt as `${system}\n\nUser: …`, even when resuming a session. The text includes `board-agent.md`, which is 13,947 bytes. Claude uses `--append-system-prompt`, so its history does not collect copies.

**Why it matters.** History grows by roughly 3,500 extra tokens per turn, at four characters per token. Kiro’s own size estimate leaves out the repeated text and the tool output, so it compacts later than it should.

**Fix.** First check whether either CLI accepts a system prompt or an agent for chat. If so, use that. Otherwise split `askSystem` into a fixed part and a per-turn part (board, job, document). Send the fixed part only when the session is new, was compacted on the previous turn, or the text’s hash has changed.

**Risk.** A CLI that compacts its own session could drop the instructions. Resend them after any compaction.

**How to check it.** Hold a three-turn chat on each CLI. The fixed text must appear once.

### All Kiro chats in a project share one conversation

A Kiro chat about one job carries the history of chats about other jobs. Claude and OpenCode keep each conversation separate.

**Evidence.** `storedSession()` in `src/board/engines/kiro.ts` reads one file, `.planning/alphonse/kiro-session`. In `ask()` it overrides the session the browser sent.

**Why it matters.** Answers can mix jobs, and context grows until a compaction or a failure.

**Fix.** Return Kiro’s `sessionId` to the browser and resume the one it sends. If sessions must survive a restart, key the stored file by board and job, and keep only a fixed number.

**Risk.** Anyone who relies on the shared chat loses it. Check why the file was added first.

**How to check it.** Open chats on two jobs. Neither may see the other’s history.

### Eval spending is not added up

Evals are the largest known cost, and no Alphonse report shows it.

**Evidence.** There were 257 local eval transcripts from 23 to 30 December, worth about $34.2 at list prices: Sonnet 5.6 $19.35, Opus 5.6 $14.73, Haiku 5.5 $0.15. Of these, 47 had no priced usage, and subagents are not included, so the real figure is probably higher. `keep` in `evals/lib/run-eval.ts` copies each run log to the `--out` folder, but nothing adds up the cost in those logs.

**Fix.** In `runEval` (`evals/lib/run-eval.ts`), read the cost from each sample’s run log and add it to that sample’s row in `results.json`. Show the total in the summary that `evals/lib/summary.ts` builds for the PR.

**Risk.** Minimal.

**How to check it.** Do one small eval run. The reported cost must equal the sum of its `result` events.

### Stages reread the same content

Later stages open files that earlier stages already read. This is the largest cost area, but much of it is deliberate: disprove and the reviews must read the code themselves.

**Evidence.** This is the share of each stage’s tool output that an earlier stage had already seen:

| Stage                 | Already seen |
| --------------------- | ------------ |
| remediate             | 73%          |
| audit-report          | 73%          |
| ship                  | 68%          |
| build-review, round 2 | 54%          |
| audit-ai-files        | 51%          |
| disprove              | 43%          |
| first build           | 23%          |

Within one pass, repeats were only 0% to 15%. Cache writes were 43% to 58% of cost. Stages load whole files with `cat` or Read. Explore, which returns only conclusions, was used in two of nine audit stages.

**Fix.** Change only the stages that write up earlier results: remediate, audit-report and ship. Have `verified.md` carry the file, line range and a short quote for each finding, so later stages open ranges instead of whole files. Cap each quote, for example at 10 lines. The stage that rules on a finding owns its entry. Do not add a shared summary for reviewers.

**Risk.** Shorter evidence can hide context. Keep the instruction to open the code when a quote is not enough.

**How to check it.** Widen the run records first. Then run `eval:security-audit` before and after. Findings must not drop. Compare cache writes for the three stages.

### Every pass loads a skill list it rarely uses

Claude Code lists every installed skill at the start of each pass. That list is about a quarter of an agent’s starting context, and most passes never use it.

**Evidence.** The list was 19,496 to 24,248 characters in all 23 transcripts checked (21 stage passes and 2 permission checks). That is roughly 5,000 to 6,000 tokens. It includes unrelated entries such as chart design and keyboard shortcuts. Five of the 23 called the Skill tool, two of them since stage agents arrived.

`CLAUDE_TOOLS` in `src/tick/files/agents.ts` gives every stage the Skill tool. Stage agents already contain their main skill’s text.

**Why it matters.** The cost is an estimated few cents per pass. More important, results depend on which skills a person has installed.

**Fix.** Show each stage only the skills it needs:

1. `nodes/spec.json` tells spec to run `simplify`, so do not remove the tool everywhere. Either give that text by path, as project skills already are, or keep the tool for spec only.
2. Test which control removes the list in `-p` mode: dropping `Skill` from the agent’s tools, `disableBundledSkills`, or `skillOverrides`.
3. Check that `simplify` loads Alphonse’s skill, and not the built-in Claude Code skill with the same name.

**Risk.** A stage may have relied on an unlisted skill. Run the evals for each changed stage.

**How to check it.** First-request context should fall by roughly the size of the list. Record the real figure.

## Low priority problems

### The loop sleeps even after progress

`cmdLoop` always waits 15 s, even when a job has moved and the next stage is ready. In project A that added 123 s to 1,597 s of agent work. It costs no tokens.

**Fix.** Have `driveRows` report whether a job moved, and skip the sleep only then. Keep the sleep when the loop is idle, held or failing, so an error cannot spin. Test both paths.

### The permission check uses the default model

`probe.ts` passes no model. Two checks cost $0.178 and $0.182. Each runs once per CLI version.

**Fix.** Pass the small tier’s model on each CLI. First confirm that permission results do not depend on the model.

### Stages share little cached text

Each Sonnet stage read 5,814 tokens from cache and wrote about 14,000, because each stage has its own system prompt. The possible gain is about $0.04 to $0.06 per pass.

**No change needed.** `docs/decisions.md` promises reuse only between jobs at the same stage, and that holds: a second spec pass read 9,169 tokens from cache.

### The loop prints nothing until its first stage ends

With no sign that work had started, the project A orchestrator checked status about six times, at roughly 70,000 tokens of context.

**Fix.** Print `started <job> <stage>` when a pass begins.

### The setup hook fails inside a sandboxed pass

All 9 project A stage passes logged `EPERM` on `~/.kiro/skills/alphonse`, from `cmdLinkSkills` in `src/tick/install/shell-setup.ts`. The passes still worked.

**Fix.** Skip `setup` when `ALPHONSE_STAGE` is set, the same variable that hides the handoff from stage agents. The error must be gone from the next sandboxed run.

## Checked and not a problem

- **History building up between stages.** It does not happen.
- **Cache expiry inside a pass.** No rebuilds were seen.
- **Lower compaction limits as a saving.** Reading context above 150,000 tokens cost about $0.47 of $23.11. Fixing compaction makes agents predictable, not cheaper.
- **Polling less often.** The idle loop and the dashboard, which polls every 2 to 3 seconds, call no model.
- **Chat summaries on a cheaper model.** Switching models loses the cache, but the summary model is cheap enough that it is not worth changing.

## Order of work

Widen the run records first, because later phases cannot be judged without them. The audit brief put that work in phase 4.

| Phase                   | Change                                                                 | Depends on                    | Size                |
| ----------------------- | ---------------------------------------------------------------------- | ----------------------------- | ------------------- |
| 1. Low-risk fixes       | Widen the run records                                                  | None                          | Medium              |
|                         | Set the compaction window by model tier                                | None; run records to track it | Small               |
|                         | Count chat size from the last request                                  | None                          | Small               |
|                         | Skip the sleep after progress, and print a start line                  | None                          | Small               |
|                         | Use the small tier for the permission check                            | None                          | Small               |
| 2. Context and sessions | Mark stage passes, and skip the handoff and setup in them              | None                          | Small               |
|                         | Tell a retried stage why it was held                                   | None                          | Small               |
|                         | Fix Kiro and OpenCode chat                                             | Chat size fix                 | Medium              |
| 3. Cost per stage       | Measure one Haiku build job and one 16-stage security audit            | Phase 1                       | Paid runs           |
|                         | Trim the skill list                                                    | Run records                   | Small, needs evals  |
|                         | Give write-up stages line ranges instead of whole files                | Run records, new measurements | Medium, needs evals |
| 4. Ongoing measurement  | Add up eval cost                                                       | None                          | Small               |
|                         | Show a per-stage trend on the board, with alerts for the targets below | Run records                   | Not sized           |

Each phase is finished when:

1. Haiku subagents no longer compact below 80,000 tokens, and every run leaves a complete row.
2. No stage pass contains another job’s handoff, and a retried stage always has its reason.
3. Cache writes are lower in the changed stages, with no loss in eval results.

Three changes affect each other:

- Fix the compaction window before taking new measurements. Otherwise they record the faulty Haiku behavior.
- Sending Kiro’s instructions once makes its size estimate more accurate, which changes when it compacts. Test that together with separate Kiro conversations.
- Trim the skill list and add line ranges one at a time, each with evals. Together, their effects on starting context and cache writes would be mixed.

## Where this should end up

Keep the current shape. The change is that everything an agent reads has a limit, an owner and an expiry.

```text
loop (no model)
  ├─ reads job.json, the single source of truth
  ├─ builds the brief: stage text │ job text + last refusal
  ├─ starts a new agent: tier model, explicit window, ALPHONSE_STAGE
  │    └─ Explore subagents: own window, return conclusions only
  ├─ advances the job, or saves the refusal
  └─ writes one usage row: tokens, peak, compactions, time, outcome
```

| Source             | Owner                      | Limit                 | Updated                          | Expires             |
| ------------------ | -------------------------- | --------------------- | -------------------------------- | ------------------- |
| Stage instructions | Alphonse release           | Warn above a set size | `tick install`                   | Next install        |
| Job state          | `job` commands             | Structured fields     | Each transition                  | Job closed          |
| Last refusal (new) | Loop                       | 300 characters        | Each refusal                     | `job.json` changes  |
| Handoff            | `job handoff`              | 4,000 characters      | Session start, orchestrator only | End of session      |
| Stage results      | The stage that writes them | Quotes capped         | That stage only                  | Kept with the job   |
| Chat session       | One conversation           | Explicit window       | Each turn                        | Compaction or close |
| Usage row          | `settleRuns`               | Fixed columns         | Once per run                     | Kept                |

Keep starting every stage fresh. Nothing in the data supports resuming one. Keep long-lived sessions only for board chat and the orchestrator, where a person is holding a conversation.

## How to test the changes

**For every change,** run `bun run check`, `bun test` and the relevant test file, and cover Claude, OpenCode and Kiro. Changes to what an agent sees also need their eval. Those are the held reason, the handoff, the line ranges and the skill list.

**To compare before and after,** use the same project commit and job. Run each side at least three times, because single passes vary. Compare starting context, peak context, cache writes, compactions, cost per completed job and eval result.

| Measure                                     | Today             | Target                             |
| ------------------------------------------- | ----------------- | ---------------------------------- |
| Runs with a complete usage row              | Not possible      | 100%                               |
| Haiku compactions below 80,000 tokens       | 14 in 8 subagents | 0                                  |
| Chat size against last request              | 2.9 to 16.1 times | Equal                              |
| Stage passes containing other jobs’ handoff | All Claude passes | 0                                  |
| Retries without a reason                    | 1 of 1            | 0                                  |
| Delay after a productive pass               | 15 to 16 s        | Under 2 s                          |
| Cost per completed job                      | Out of date       | Set after the phase 3 measurements |

Also check that failures are handled:

- Stop a pass halfway. The job must resume, and the row must say `interrupted`.
- Refuse a stage twice. The job must still be held, with its reason shown.
- Force a compaction at a low window. The stage must still finish and report.
- Open an old job after the database change. Its history must still display.

**Roll back** a change if eval results drop, if held jobs increase, or if cost per completed job rises across three runs.

## Still unknown

1. Does a subagent’s `autoCompactWindow` still apply when `CLAUDE_CODE_AUTO_COMPACT_WINDOW` is set?
2. Do subagent compactions appear in the `stream-json` output?
3. What do build, build-review, polish and ship cost on Haiku, and how often do they compact?
4. How large are real board chats? None were in the logs.
5. How do Kiro and OpenCode behave in practice? Neither had runs to measure.
6. Why did one of project B’s jobs go from build to needs-human eight times on 13 December? I did not investigate it.
