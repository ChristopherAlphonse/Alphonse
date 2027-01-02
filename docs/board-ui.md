# Using the board

The board is a local web page at `127.0.0.1:<port>` that shows every job, its files and its decisions. This page lists every screen and control, says which actions cannot be undone, says which actions send data off your machine, and lists the keyboard shortcuts and status colours.

The board talks only to its own local server. It makes no third-party calls, loads no external scripts and has no telemetry. Only the actions marked **leaves machine** in this page send anything outside your computer.

## Actions that need care

| Action                                                              | Where             | Cannot be undone?                                                     | Leaves machine?                               |
| ------------------------------------------------------------------- | ----------------- | --------------------------------------------------------------------- | --------------------------------------------- |
| **Open PR/MR** / **Update PR/MR**                                   | Job panel         | Yes: pushes the branch and creates or updates the PR/MR               | Yes: `git push` and `gh` or `glab`            |
| **Post comments**                                                   | Job panel         | Yes: comments land on the GitLab MR; delete them on GitLab to reverse | Yes: a Kiro agent posts through GitLab MCP    |
| **Send to agent** / comment box                                     | File editor       | The agent may edit a job file, add rules or start jobs                | Yes: agent CLI to its model provider          |
| **Send** (chat bar)                                                 | Ask bar           | Same as above, in Act mode                                            | Yes: agent CLI to its model provider          |
| **Delete N earlier**                                                | Sessions drawer   | Yes: deletes earlier session run logs                                 | No                                            |
| **Remove** / **Confirm remove**                                     | Worktrees popover | Yes: removes a clean, merged worktree folder; the branch is kept      | No                                            |
| **Archive N finished**                                              | Board bar         | No unarchive button in the board                                      | No                                            |
| **Apply** (pipeline change)                                         | Overview panel    | No undo button; propose it again to reverse                           | No                                            |
| **Discard** (pipeline change)                                       | Overview panel    | Discards the pending proposal only                                    | No                                            |
| **Restore audit history**                                           | Job panel         | Yes: reseals the audit log at the current job state                   | No                                            |
| **Approve spec** / **Commit locally** / **Unblock** / **Try again** | Job panel         | Each records a permanent state change in the audit log                | No                                            |
| **Sync: Update now**                                                | Sync popover      | Rewrites generated files and may restart the board                    | No                                            |
| **Save** / **Reload and discard mine** / **Discard and close**      | File editor       | Overwrites or discards file text; no undo in the board                | No                                            |
| **Compact** menu                                                    | Top bar           | Picking the previous choice restores it                               | No                                            |
| **Review this branch**                                              | Job panel         | Creates a new review job                                              | No (its agents call the model provider later) |

## Top bar

**Docs** shows its name. The other controls on the right are icons, and hovering one shows its name and current state.

| Control                         | What it does                                                                                                                                                                                                                               |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Boards** (sidebar icon)       | Shows or hides the board list. Saved in your browser.                                                                                                                                                                                      |
| **Home** (project name)         | Closes Docs, Sessions, the open file and the open job, and returns to the board overview.                                                                                                                                                  |
| **Status text**                 | Shows `connecting`, `offline, retrying`, `restart the board: its code changed since it started`, `page code changed: save your edits, then reload`, or a refusal message.                                                                  |
| **Docs**                        | Opens the Docs view: the pages in the Alphonse install's `docs/` folder.                                                                                                                                                                   |
| **Sessions**                    | Opens the Sessions drawer: every agent run, stage run, chat turn, tick log and audit log. It shows a live count and dot while an agent runs.                                                                                               |
| **Worktrees**                   | Opens the Worktrees popover. It appears after the worktree report loads and shows an amber dot when a worktree needs a look.                                                                                                               |
| **Sync**                        | Opens the Sync popover. The tooltip starts with `Up to date`, `Update available` (with a dot), `Retry update`, `Updating…` or `Updated`. It is disabled while an update runs.                                                              |
| **Compact**                     | Opens a menu: Off, 30%, 40%, 50% or 60%. A choice saves `auto_compact` and `compact_at` in `.planning/alphonse/config.json` for the whole board: the chat bar and every stage run. The tooltip starts with `Compact 50%` or `Compact off`. |
| **Collapse panel** (edge arrow) | Hides or shows the side panel. Saved in your browser.                                                                                                                                                                                      |

The browser tab title shows the project name and `(N)` when N jobs need you.

## Boards sidebar and settings

| Control                                                      | What it does                                                  |
| ------------------------------------------------------------ | ------------------------------------------------------------- |
| Board rows: **Feature**, **Code review**, **Security audit** | Switch the active board. The badge counts jobs that need you. |
| Drag a board row onto another row                            | Reorders the board list. Saved in your browser.               |
| Drag a board row onto the canvas                             | Opens that board.                                             |
| **Settings**                                                 | Opens the Settings popover.                                   |

The Settings popover has one setting: **Light** or **Dark** theme. It applies at once and is saved in your browser.

## Board bar

| Control                                          | What it does                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Board name                                       | Shows the board label. Its tooltip is the board's one-line description.                                                                                                                                                                                                                                                    |
| Filter tabs **Pipeline** / **Needs you** (count) | Show all jobs, or only jobs that need you. For the finished filter the label is **Ready to land** on Feature, **Reported** on Code review and **Audited** on Security audit. The filter is kept in the address (`?show=needs` or `?show=done`). A tab with no jobs is greyed out. Left and Right arrows move between tabs. |
| **Archive N finished**                           | Shown when finished jobs exist. Moves finished jobs to `.planning/alphonse/archive`, releases their worktrees and keeps their branches. You cannot unarchive from the board.                                                                                                                                               |

## Canvas

| Control               | What it does                                                                                                                 |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Stage columns         | One column per stage in the active pipeline order, with its label, job count and description. A stage is also called a node. |
| Job chip              | Selects the job and opens it in the side panel. The dot colour shows its state (see [Status colours](#status-colours)).      |
| Lanes                 | One lane per board, or one per repository when jobs exist in more than one.                                                  |
| **−** / **⤢** / **+** | Zoom out, fit to window, zoom in. The zoom is not saved.                                                                     |

## Side panel: overview

| Control             | What it does                                                                                                                                                                                 |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Needs you list      | First in the panel, with a count. One button per job that waits on you. Click it to open that job.                                                                                           |
| Pipeline change box | Shown when a pipeline change is waiting (`.planning/alphonse/pipeline-proposal.json`). Shows the proposed operations and the new stage order.                                                |
| **Apply**           | Writes the proposed stage order to `.planning/alphonse/pipeline.json`. Disabled when the proposal is stale. Refused while a job sits in a stage the change removes. There is no undo button. |
| **Discard**         | Deletes the pending proposal. Ask Alphonse Bot to propose the change again if needed.                                                                                                        |
| About this board    | The board description. With no jobs it says: “No jobs yet. Ask an agent to run it, or type below.”                                                                                           |

## Side panel: job view

| Control                               | What it does                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **←** back                            | Closes the job and returns to the overview.                                                                                                                                                                                                                                                                                           |
| Job header                            | Job kind, title, latest activity (or the job id), and the place: branch, worktree, review range or `investigation`.                                                                                                                                                                                                                   |
| Stats                                 | Round (`n/limit`), tasks (`done/total`), or review findings and blockers. Then what the job's finished runs spent, as the CLI reports it: dollars, credits, or a token count when the runs were free.                                                                                                                                 |
| **Open PR/MR** / **Update PR/MR**     | Shown when the job has a PR body. Pushes the branch, then creates or updates the PR/MR with `gh` or `glab`. No confirmation dialog. The link appears under the button.                                                                                                                                                                |
| PR/MR link                            | Opens the forge page in a new browser tab.                                                                                                                                                                                                                                                                                            |
| Needs you callout                     | Shows the primary human action: **Approve spec**, **Commit locally**, **Unblock** or, when a job stalled, **Try again**, with the reason and what to do. A long reason is cut to three lines; **Show all** expands it into a box that scrolls.                                                                                        |
| **Restore audit history**             | Shown when a job has no audit history to compare. Appends a `restore` line and reseals the audit log. Refused if the approved spec changed or the recorded commit is missing.                                                                                                                                                         |
| **Review this branch**                | Shown on a finished build job. Creates a read-only review job for the branch. Afterwards the section shows `Review job: <id>`.                                                                                                                                                                                                        |
| Comments status and **Post comments** | Shows whether `comments.md` is waiting, requested or posted. **Post comments** starts a Kiro agent that posts `comments.md` to the GitLab MR as one review and writes `posted.md`. If Kiro is not enabled or not on PATH, or the agent fails, the request stays in `job queue` for your orchestrator session. No confirmation dialog. |
| Status chips                          | Gate pass or fail, commit short SHA, findings and blockers, and reviewer verdicts.                                                                                                                                                                                                                                                    |
| Files                                 | One row per job file. Click a row to open it in the editor.                                                                                                                                                                                                                                                                           |
| Skills (collapsed)                    | The stage skill and stack tags for the job.                                                                                                                                                                                                                                                                                           |
| Stage note and **Save note**          | Writes a note for the current stage of this job. The next agent for that stage must follow it. Save an empty note to clear it.                                                                                                                                                                                                        |

## File tabs and editor

| Control                                    | What it does                                                                                                                                                                                                                            |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| File tab                                   | Focuses that editor. A dot marks unsaved changes. Enter or Space focuses the tab from the keyboard.                                                                                                                                     |
| Tab **×** or middle-click                  | Closes the tab. If the file has unsaved text, the editor comes forward and asks first.                                                                                                                                                  |
| **← Board**                                | Leaves the editor view but keeps the tab open.                                                                                                                                                                                          |
| **Save** or Cmd/Ctrl+S                     | Saves the file. The server refuses a save when the file changed on disk, when a guarded `STATUS:`-style line changed, or when the request is invalid.                                                                                   |
| **Close**                                  | Closes the editor and asks first if unsaved text exists.                                                                                                                                                                                |
| Banner actions                             | **Reload and discard mine**, **Discard and close** and **Keep editing** appear when the file changed on disk, when you close with unsaved text, or when a save is blocked. The discard actions lose your local text.                    |
| Preview pane                               | Rendered Markdown, with tables and local Mermaid diagrams. A table's header stays in view while you scroll its rows. Click to move the caret to that source line; select text to quote it in a comment. Scroll is linked to the source. |
| Gutter                                     | Line numbers. Click selects a line; Shift-click extends the range and opens the comment box. Lines marked with a lock (`STATUS:`-style lines) cannot be changed here. A dot marks lines quoted in a comment thread.                     |
| Comment box                                | Quote text, type what should change, then click **Send to agent** or press Cmd/Ctrl+Enter. Unsaved edits are saved first. The agent's answer appears in the thread.                                                                     |
| **Comment on this file** (floating button) | Opens or closes the comment box.                                                                                                                                                                                                        |
| **×** or Esc in the comment box            | Closes the comment box.                                                                                                                                                                                                                 |
| Edit box action button                     | When the open file is the file for a waiting human action (for example `spec.md`), the header shows the same action button, such as **Approve spec**.                                                                                   |

The editor stores open tabs, unsaved text, comment drafts and threads in your browser (`localStorage`). They do not leave your machine.

## Docs view

| Control          | What it does                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------ |
| **Filter pages** | Filters the page list by title or file name.                                               |
| Page buttons     | Open a page. The tooltip shows `docs/<name>.md`.                                           |
| On this page     | The heading outline. Click a heading to jump to it; it follows your scroll.                |
| **Copy**         | Copies a code block to the clipboard and changes to `Copied` or `Copy failed`.             |
| Links            | A link to another page in `docs/` opens in the Docs view. Other links open in the browser. |

While Docs is open, messages in the chat bar go to Alphonse Bot with the open page named, so questions about “this page” are answered from that file.

## Sessions drawer

| Control                                        | What it does                                                                                                                                                                                                                 |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **← Board**, Esc or click outside              | Closes the drawer.                                                                                                                                                                                                           |
| **Show runs for**                              | Filters runs and the audit log by job.                                                                                                                                                                                       |
| Run count and tokens                           | Number of runs and the token total for the filtered set.                                                                                                                                                                     |
| **Delete N earlier**                           | Deletes the run log files of every earlier board session. One click, no confirmation, no backup.                                                                                                                             |
| Stages / Workers / Chat / Tick log / Audit log | The run list for this session, the subagents of a run, chat turns, the last 400 lines of `loop.log`, and the last 300 `audit.log` lines.                                                                                     |
| Run header and **All agents**                  | Shows the harness, model and state, then labelled figures: In, Out, Cache read, Cache write, Cache hit and Compacted. The drawer header shows only the run count and one token total. **All agents** clears a worker filter. |
| Transcript rows                                | Text, tool calls (expand for input and output), results, errors and compaction rows.                                                                                                                                         |
| Live updates                                   | The drawer refreshes every 3 s while open and every 15 s while closed. It reads local files only.                                                                                                                            |

## Worktrees popover

| Control                            | What it does                                                                                                                                                                                                                                                                                            |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Refresh** (icon)                 | Reloads the worktree report. The server caches it for 5 seconds.                                                                                                                                                                                                                                        |
| Table                              | Every worktree of the repository: branch with its path from the repository root, the job with the board and column it shows in, uncommitted changes, ahead/behind counts and last commit. Flags (`merged`, `missing`, `idle <n>d`) show as amber chips beside the branch.                               |
| **Remove** then **Confirm remove** | Two clicks. Runs `git worktree remove <path>`, or `git worktree prune` when the folder is missing. The server refuses a worktree that is unknown, the main checkout, owned by a job, dirty, unmerged or locked. The branch is kept. The log goes to `.planning/alphonse/worktrees.log` and `audit.log`. |

## Sync popover

| Control             | What it does                                                                                                                                                                                                                                                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status line         | Either **Up to date**, or **Update available** with each reason as a list item. The skill's commit is shown below; the sync log only after a sync has run.                                                                                                                                                                                                    |
| **Update now**      | Runs `tick setup`: refreshes generated policy files, writes `config.json` if missing, links skills and updates the stop alias. If the board runs older code than the skill on disk, a new board starts and the old one retires after 3 seconds; the page moves to the new link. Result and output are saved in `.planning/alphonse/sync.log` and `audit.log`. |
| Commit line and log | The skill version, the last commit subject and time, and the last 10 sync log entries.                                                                                                                                                                                                                                                                        |

## Ask bar (Alphonse Bot)

| Control                       | What it does                                                                                                                                                                                                                                                                               |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Question box                  | Type a message. The placeholder is “Tell Alphonse Bot what to change on the board”, or “Ask Alphonse Bot about this page” while Docs is open. Enter sends; Shift+Enter adds a new line.                                                                                                    |
| **Send** (arrow)              | Sends the message to the selected agent CLI and shows the answer. See [Alphonse Bot](bot.md) for the full path.                                                                                                                                                                            |
| Engine picker                 | Choose Claude, OpenCode or Kiro from the enabled engines. Switching clears the chat session for every board.                                                                                                                                                                               |
| Model menu                    | Choose the model for the selected CLI, or **Default**. Hidden for OpenCode.                                                                                                                                                                                                                |
| Effort menu                   | Choose Low, Medium, High, Extra high, Max, or **Default**.                                                                                                                                                                                                                                 |
| Context indicator (`N% full`) | Shows how full the open job's chat is. Each job on a board has its own chat, and so does a board with no open job. Claude and OpenCode report the size of the main agent's last request. Kiro reports no tokens, so its figure is an estimate from the length of the messages and answers. |
| **Log**                       | Shows or hides the chat log sheet.                                                                                                                                                                                                                                                         |
| Chat sheet **×** / Esc        | Closes the log sheet.                                                                                                                                                                                                                                                                      |
| **Compact**                   | The top-bar menu. A percent means the ask bar and every stage run compact past that share of the context window; Off leaves each CLI's own default.                                                                                                                                        |

The chat bar has no Act-mode switch: every board chat message runs in Act mode. See [Alphonse Bot](bot.md#what-it-can-and-cannot-change).

## Keyboard shortcuts

| Key                | Where       | Action                                                                                                  |
| ------------------ | ----------- | ------------------------------------------------------------------------------------------------------- |
| Enter              | Chat box    | Send the message in the chat bar (`Shift+Enter` adds a new line).                                       |
| Cmd/Ctrl+Enter     | Comment box | Send the comment to the agent.                                                                          |
| Cmd/Ctrl+S         | Editor      | Save the file.                                                                                          |
| Esc                | Anywhere    | Close the open menu or popover; in the chat sheet close the sheet; in the editor close the comment box. |
| Left / Right arrow | Filter tabs | Move to the adjacent filter tab that has jobs.                                                          |
| Enter / Space      | File tab    | Focus the tab's editor.                                                                                 |
| Middle-click       | File tab    | Close the tab.                                                                                          |

There are no other keyboard shortcuts.

## Status colours

| Dot            | Meaning                                                            |
| -------------- | ------------------------------------------------------------------ |
| `warn` (amber) | The job needs you: approve the spec, commit, unblock or try again. |
| `bad` (red)    | The last gate failed, or the job has blockers.                     |
| `ok` (green)   | The job is finished: ready or rejected.                            |
| `live` (blue)  | The job is running or ready for the next pass.                     |

## Undo and recovery

- **Approve spec, Commit locally, Unblock, Try again, Restore audit history** are recorded in the audit log and have no undo button. Approve again after editing `spec.md`; commit with git; park again only through a new run.
- **Delete N earlier** deletes run log files. There is no backup. The audit log still records what happened.
- **Archive N finished** moves job folders under `.planning/alphonse/archive`. The folders remain on disk; moving one back into `.planning/alphonse/jobs/` restores it.
- **Worktrees Remove** only accepts clean, merged worktrees that no job owns. The branch stays.
- **Pipeline Apply** writes `.planning/alphonse/pipeline.json`; propose the reverse change to undo it.
- **Sync Update now** rewrites generated files. Files Alphonse did not write are backed up as `<file>.alphonse-backup` first.
- **Open PR/MR** and **Post comments** change the forge. Reverse those on GitHub or GitLab.

To stop everything, undo the setup, or uninstall, see [Operations runbook](operations.md#stop-undo-and-uninstall).
