# Alphonse Bot

Alphonse Bot is the chat bar on the board. You type a message; the board runs one of your installed agent CLIs (Claude Code, OpenCode or Kiro) with the bot's instructions and shows the reply. This page explains the full path of one message, what the bot can and cannot change, the model and effort settings, the limits, and what leaves your machine.

## What it is

The bot is not a separate service. It is a short-lived agent run started by the local board server, using the same agent CLI and the same model provider as your stages. Its rule book is [`board-agent.md`](../board-agent.md) at the repository root, which the board adds to the prompt on every turn.

It answers questions about the board and makes a small set of changes through `bin/job`. It cannot approve a spec, commit, unblock, advance a stage, edit `job.json`, edit your code or merge.

## Path of one message

| Step               | Where                                                          | What happens                                                                                                                                                                                                                                                                                                       |
| ------------------ | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1. Input           | `dashboard/ask/composer.tsx`                                   | You type in `#ask-input`. Enter sends; Shift+Enter adds a line. Empty text is ignored.                                                                                                                                                                                                                             |
| 2. Send            | `dashboard/ask/transport.ts`                                   | The board adds your bubble and posts `{board, id, question, session, engine, model, effort, doc}` to `/api/ask`. The client waits up to 310 seconds.                                                                                                                                                               |
| 3. Server          | `src/board/server/routes-post.ts` → `src/board/engines/ask.ts` | The server checks the board, engine, model name and effort, finds the CLI on `PATH`, and starts it with `act: true`.                                                                                                                                                                                               |
| 4. Prompt          | `src/job/commands/board.ts` `askPrompt()`                      | Builds the instructions: the project path, the open job, the Docs page if any, the allowed `bin/job` commands, your standing rules, review-board restrictions, the Act block, and the full text of `board-agent.md`. [How they reach each CLI](#how-the-instructions-reach-each-cli) differs.                      |
| 5. Run             | `src/board/engines/run.ts` → driver                            | Spawns the CLI in the project folder with `ALPHONSE_ROOT` and `ALPHONSE_CHAT_KEY` in the environment. One agent runs at a time per project. The 300-second limit then kills the process group. Output is logged to `.planning/alphonse/runs/<start>-<pid>.jsonl`.                                                  |
| 6. Parsing         | `claude.ts`, `opencode.ts`, `kiro.ts`                          | Reads the reply, session id and token counts from the CLI output. OpenCode runs `--format json`: the parser takes the main session's final `text`, `error` events, and adds up the input, cache, output and reasoning tokens of the last `step_finish` event; output with no JSON events falls back to plain text. |
| 7. After the reply | `ask.ts`, `chat.ts`, `routes-post.ts`                          | Counts context tokens, maybe compacts the chat, applies any pipeline proposal the bot made, appends the turn to `.planning/alphonse-board/chat.jsonl`, and returns the answer.                                                                                                                                     |
| 8. Display         | `dashboard/ask/transport.ts`                                   | Shows the answer (Markdown for the bot), updates the context indicator, and refreshes the board. On page load, the last 200 turns come from `/api/chat`.                                                                                                                                                           |

## How the instructions reach each CLI

| Engine         | How                                                                                              | In the conversation history     |
| -------------- | ------------------------------------------------------------------------------------------------ | ------------------------------- |
| Claude Code    | `--append-system-prompt`, whole, with every message                                              | No                              |
| Kiro, OpenCode | The long part in the first message. Every message names the open job, the Docs page and the mode | Yes, so the long part goes once |

On Kiro and OpenCode the board sends the long part again when the chat may not hold it any more:

- the board, Act mode, a standing rule or `board-agent.md` changed;
- the previous turn failed, or the CLI answered from another session;
- the board restarted, so it no longer knows what it sent;
- the CLI compacted the session itself. Kiro says so in its output. OpenCode does not, so the board looks for a request that is smaller than the one before it. If OpenCode reports no sizes, the long part goes with every message.

When a CLI compacts at the start of a turn, that one turn can run without the long part. Every message therefore also repeats that only the listed commands may change the board, and on a review board that nothing may be edited or posted.

The board does not use `--agent` for this. A Kiro agent is a file in the project or home folder that also sets tools, and its docs do not say what happens when a chat resumes with a changed one. OpenCode can take an agent in `OPENCODE_CONFIG_CONTENT`, but its background service [does not read that variable](https://github.com/anomalyco/opencode/issues/70374) from a run, and the agent's `system` [replaces](https://opencode.ai/docs/agents/) OpenCode's own prompt.

## Built-in commands and controls

There are no slash commands and no command parser. You ask in plain language, and the bot runs one of the `bin/job` commands that `askPrompt()` allows. The rules in `board-agent.md` tell it when to use each one.

| Allowed command                       | Effect                                                                                                                                      | Can you undo it?                                                |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `job brief <id> <stage> <text>`       | Sets or clears a stage note for one job.                                                                                                    | Yes: set an empty text.                                         |
| `job note <id> <text>`                | Adds a status line to a job.                                                                                                                | The old line stays in history.                                  |
| `job edit <id> <file.md> <old> <new>` | Exact single-occurrence edit of a job Markdown file. Refuses `STATUS:`-style lines. Audited. Only works from the chat bar.                  | Edit it back by hand or with another request.                   |
| `job standing add/list/rm`            | Adds, lists or removes a project standing rule. Changes only from the chat bar.                                                             | `standing rm <number>`.                                         |
| `job pipeline show/propose/clear`     | Shows stage orders, proposes an add, remove or move from the catalog, or clears the proposal.                                               | `pipeline clear`; an applied change needs the reverse proposal. |
| `job create <id> <title>`             | Starts a build job. With `--quick`, a quick build; with `--investigate`, a read-only review; with `--security`, a read-only security audit. | Retire the job or delete its folder.                            |
| `job times`                           | Prints stage durations from the audit log.                                                                                                  | Read-only.                                                      |
| `job act on` / `job act off`          | Sets or removes the 30-minute `.planning/alphonse/act-until` timestamp.                                                                     | `act off`.                                                      |
| `git add`, `git commit`, `git push`   | Plain git, never forced. Not allowed on the Code review and Security audit boards.                                                          | A push changes the remote branch.                               |

The bot also gets the **Model**, **Effort**, **Engine** and **Log** controls in the ask bar. They are described in [Using the board](board-ui.md#ask-bar-alphonse-bot).

### Act mode

The board always sends `act: true` for a chat turn (`CHAT_BAR_ONLY_ACTS` in `routes-post.ts`), so every chat message runs in Act mode. In Act mode the bot may start jobs and a pipeline proposal it makes is applied automatically when the reply arrives; the answer then ends with `Applied. The pipeline is now: …`. A refused apply leaves the proposal under **Pipeline change** for you to review.

When invoked from the command line, `job act on` writes `.planning/alphonse/act-until` for 30 minutes and `askPrompt()` can render a chat-mode prompt with `act=false`. The board does not use that mode and shows no Act switch or timer. Do not expect a visible Act indicator.

## What it can and cannot change

| Area                                                                                                        | Can the bot change it?                                                                                               | How it is enforced                                                                                                                                 |
| ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Job Markdown files (`spec.md`, `pr-body.md`, `comments.md`, …)                                              | Yes, with `job edit`, exact text only. Guarded `STATUS:`-style lines cannot change. Every edit is audited as `edit`. | `bin/job` refuses guarded lines and non-chat callers.                                                                                              |
| Stage notes and job activity notes                                                                          | Yes.                                                                                                                 | `bin/job brief`, `bin/job note`.                                                                                                                   |
| Standing rules                                                                                              | Yes, from chat.                                                                                                      | `bin/job standing` checks the chat key.                                                                                                            |
| Pipeline                                                                                                    | Yes: propose, and the board applies on reply in Act mode.                                                            | `bin/job pipeline`; apply runs inside the board process.                                                                                           |
| New jobs                                                                                                    | Yes, in Act mode.                                                                                                    | `bin/job create`; ids must be unused.                                                                                                              |
| `job.json`, `audit.log`, `audit.seal`, `config.json`, `standing.md`                                         | No.                                                                                                                  | Guard write rules block them; `lib/job` has no command to edit them.                                                                               |
| Approve spec, Commit locally, Unblock, Restore audit history, Review this branch, Post comments, Open PR/MR | No.                                                                                                                  | These are human-only board actions (`humanOnly()`). The bot can only tell you which button to click.                                               |
| Code in the worktree                                                                                        | No.                                                                                                                  | Review board: prompt forbids it. Build board: the bot is told not to edit code, but only Claude Code restricts its tools to that rule (see below). |
| Merging a PR or MR                                                                                          | Never.                                                                                                               | No code path merges or approves.                                                                                                                   |

### Enforcement differs by agent CLI

| Engine      | What tools it gets                                                                                                                                                                       | What enforces the boundary                                                                                                                                                                                   |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Claude Code | `Read`, `Grep`, `Glob`, and `Bash` limited by `--allowedTools` to the listed `job` subcommands plus `git add`/`commit`/`push` on build boards. Empty MCP config (`--strict-mcp-config`). | **Enforced by CLI flags and `bin/job` checks.**                                                                                                                                                              |
| Kiro        | `--trust-tools=execute_bash,fs_read` — full shell, no command allow-list.                                                                                                                | **Prompt, plus `bin/job` checks.** A shell command outside the prompt is not blocked by the chat driver.                                                                                                     |
| OpenCode    | `run --auto --format json`. With the generated project files present, top-level `permissions` and `policies` and the `.opencode/plugins/alphonse-guard.js` plugin also load.             | **Project permission rules, policies and guard plugin, plus `bin/job` checks.** `--auto` auto-approves permission asks that are not denied, but explicit `deny` rules, `policies` and the guard still apply. |

This is documented in `src/board/engines/types.ts`. On Kiro, your standing rules and `board-agent.md` are the only restriction on what shell commands the bot chooses to run. On OpenCode the board runs from the project root, so it inherits the generated `opencode.jsonc` and guard plugin when `bin/tick setup` (or `install`) has written them; the project `policies` that deny MCP can still be lifted by higher-authority OpenCode configuration ([MCP](mcp.md#where-mcp-is-turned-off)).

## Model and effort

The board chat uses the engine picker, the model menu and the effort menu in the ask bar. Full details for all three CLIs are in [Models and effort](models.md#board-chat).

- **Engines:** only engines listed in `engines` in `config.json` are allowed. With no `engines` key, only the configured `harness` is allowed. The CLI must also be on `PATH`.
- **Model list:** Claude Code shows a fixed list; Kiro's list comes from `kiro-cli chat --list-models` (cached until the board restarts); OpenCode hides the model menu.
- **Effort:** `low`, `medium`, `high`, `xhigh`, `max`; any other value is dropped.
- **Defaults:** with no pick, the server uses the cheapest setting for Claude (`haiku`, `low`) and Kiro (`claude-haiku-5.5`, `low`). OpenCode receives no model or effort flag, so its own configured default applies. The UI shows `Default (big pickle)` and `Default (low)` for OpenCode as placeholders; those values are not sent.

## Limits

| Limit                           | Value                                                                                                                        | Source                             |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| One agent at a time per project | Shared `run/agent.lock` with stage passes. A busy slot answers: “another agent is running for this project (one at a time).” | `src/board/engines/run.ts`         |
| Agent timeout                   | 300 seconds; the whole process group is killed and the run is recorded as `timed-out`. The browser waits 310 seconds.        | `ASK_TIMEOUT` in `run.ts`          |
| Question length                 | Cut to 4,000 characters before it reaches the CLI.                                                                           | `MAX_QUESTION_CHARS` in `types.ts` |
| Error text                      | Tail of 500 characters.                                                                                                      | `ERROR_TAIL_CHARS` in `types.ts`   |
| Model name                      | 1 to 100 characters: letters, digits, `.` `_` `:` `/` `@` `#` `-`.                                                           | `MODEL_NAME` in `registry.ts`      |
| Request body                    | 64 KiB.                                                                                                                      | `MAX_BODY` in `routes-post.ts`     |
| Chat history                    | `.planning/alphonse-board/chat.jsonl` keeps the last 200 turns; when it exceeds 1 MB it is rewritten to the last 200 turns.  | `src/board/server/chat.ts`         |
| Run logs                        | Newest 200 files kept.                                                                                                       | `src/job/runs.ts`                  |
| Auto-compact                    | On by default. Triggers at `compact_at`% (default 50, max 95) of `compact_window` (default 200,000 tokens).                  | `src/board/engines/compact.ts`     |

## Auto-compact and context full

When the estimated context for the chat session reaches the limit, the board:

1. runs one summary turn on the cheapest setting of the same engine (Claude `haiku`/`low`, Kiro `claude-haiku-5.5`/`low`; no flags for OpenCode) with the instruction “Do not run any tools”;
2. starts a fresh session;
3. sends the instructions and, after them, the summary under `Summary of the earlier chat:`;
4. prefixes the reply with “Compacted the earlier chat to keep it fast. A summary of it carried over.”.

The summary turn is not written to `chat.jsonl`. Choosing Off in the top bar's **Compact** menu sets `"auto_compact": false` in `.planning/alphonse/config.json` for the whole board: chat and every stage pass. Choosing 30%, 40%, 50% or 60% turns it on and saves that `compact_at`. The context indicator (`N% full`) comes from the server response. For Claude and OpenCode it is the size of the main agent's last request; for Kiro, which reports no tokens, it is an estimate: the length of every message sent, instructions included, and of every answer. What Kiro's tools read is not counted.

## What leaves your machine

Alphonse has no telemetry and the board makes no outbound request. The bot itself does not connect to a provider. The agent CLI it starts does:

- Your question, the system prompt, `board-agent.md`, your standing rules, the open job context, the Docs page path when Docs is open, and the conversation history (through the CLI session) go to that CLI's model provider. The absolute project path is in the prompt.
- The bot can read files with its tools; anything it reads may be sent to the provider in the same turn.
- On build boards, the prompt allows plain `git push`, which sends the branch to your remote.
- The bot can create a job whose later stages call the provider as usual.

Data written locally: `.planning/alphonse-board/chat.jsonl`, `.planning/alphonse/runs/*.jsonl`, `.planning/alphonse/run/auth-<engine>.block` after a refused login, and the board's `chat.sha256` (SHA-256 of the chat key, mode `0600`). The chat key itself stays in memory.

## Errors you can see

| Message                                                                                  | Cause                                                                        | Fix                                                      |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------- |
| `offline`                                                                                | The board did not answer the request.                                        | Check the board window and the terminal that started it. |
| `<engine> was not found on PATH`                                                         | The selected CLI is not installed in the board's environment.                | Install it or pick another engine.                       |
| `<engine> is not enabled. Add it to engines in .planning/alphonse/config.json.`          | The engine is not in `engines`.                                              | Add it to `engines` and restart the board.               |
| `another agent is running for this project (one at a time). Try again when it finishes.` | A stage pass or another chat holds `agent.lock`.                             | Wait for it to finish.                                   |
| `<engine> needs you to sign in again. … Sign in yourself, then run: rm <path>`           | The CLI reported a login failure; the board wrote `run/auth-<engine>.block`. | Sign in, then delete the file.                           |
| `bad model name '<name>'`                                                                | The model name failed the allowed-character check.                           | Pick a model from the menu.                              |
| `chat failed: timed out after 300s`                                                      | The agent ran past 300 seconds.                                              | Ask a smaller question or check the CLI.                 |
| `chat failed: …`                                                                         | The CLI exited with an error. The message is the tail of its error output.   | Read the run transcript under **Sessions**.              |
| `… your next message starts a new chat without the earlier messages.`                    | Claude could not find the chat session, or Kiro failed while continuing one. | Send the message again.                                  |
| `no board '<name>'`                                                                      | The request named a board the server does not know.                          | Reload the board.                                        |
| `claude returned nothing`                                                                | The CLI produced no result event.                                            | Check the CLI login and run log.                         |

## Storage and clearing

The chat history lives in `.planning/alphonse-board/chat.jsonl`. There is no clear-chat button in the board. Every job on a board has its own conversation, and so does a board with no open job, on all three CLIs. The bot does not see what you said in another one, although the chat log shows them all in one list. The open page holds the conversations: to start fresh ones, switch the engine or reload the page. To erase saved history, stop the board and delete `chat.jsonl`; the next board start recreates it. **Sessions → Delete N earlier** removes earlier session run logs, not the chat log.

## Related pages

- [Using the board](board-ui.md): every control on the board.
- [Models and effort](models.md): defaults and CLI flags.
- [Data and state](data-and-state.md): every file and what leaves the machine.
- [Security architecture](security.md): board auth, keys, known gaps.
- [`board-agent.md`](../board-agent.md): the bot's full rule book.
