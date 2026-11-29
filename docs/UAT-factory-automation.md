# UAT: factory runs itself, stays current, and ends with your session

Who runs this: the person who uses the factory. You need a terminal, a browser and any git project that is not this one. Each case says what to type and what you should see. Mark each Pass or Fail and sign at the bottom.

**Before you start.** Pick a throwaway git project and `cd` into it. Let `FACTORY` be the path of this skill's `factory` folder. Check that nothing is running: `pgrep -fl "bin/board watch"` and `pgrep -fl "tick loop"` print nothing.

## UAT-01: Setup needs no questions

1. In the throwaway project, start `claude` and type `/factory` followed by a small idea.
2. Watch for any question that asks you to say yes to setup.

**Expected:** none. The agent prints the board link, and `.planning/factory/config.json` and `.claude/agents/factory-build.md` now exist.

## UAT-02: Your own settings survive

1. Before UAT-01, put a hook of your own in the project's `.claude/settings.json` and note it.
2. After UAT-01, open the file.

**Expected:** your hook and rules are still there, the factory's guard hook is added next to them, and `.claude/settings.json.factory-backup` holds the file as it was.

## UAT-03: The update button, success

1. Open the board link. In the top bar find the chip beside the tabs.
2. Delete `.claude/agents/factory-build.md`, wait up to 30 seconds. The chip reads **Update available**.
3. Click the chip, then **Update now**.

**Expected:** the chip reads **Synced** followed by a short commit id. The popover log shows `ok` and the files it installed. `.planning/factory/sync.log` has one new line.

## UAT-04: The update button, failure is visible

1. Make `.claude/settings.json` invalid, for example add `{ not json` at the top.
2. Click the chip, then **Update now**.

**Expected:** the chip reads **Sync failed** in red. The log says the file is not valid JSON. Your file is unchanged. Fix it, click again, and the chip returns to **Synced**.

## UAT-05: The worktree table

1. In the project run `git worktree add ../scratch-side -b scratch-side`, then add any file in `../scratch-side`.
2. In the board, click the **Worktrees** chip.

**Expected:** the main checkout and `scratch-side` are both listed. `scratch-side` shows `1 changed` and the flags `dirty, not a factory job`. The chip counts it as needing a look.

## UAT-05b: Removing a finished worktree

1. Make a worktree that is already merged: `git worktree add ../scratch-done -b scratch-done`, then make one commit on `main`.
2. Open the **Worktrees** chip. `scratch-done` shows the flag `merged` and a **Remove** button. `scratch-side` from UAT-05 has none, because it has changes.
3. Click **Remove**, then **Confirm remove**.

**Expected:** the row disappears, the folder `../scratch-done` is gone, `git branch --list scratch-done` still lists the branch, and the popover says "Removed". `.planning/factory/worktrees.log` has one line.

## UAT-06: Closing the session ends everything

1. With the board open, run `pgrep -fl "bin/board watch"` and note it runs.
2. In the terminal where `claude` runs, press Ctrl+C twice, or close the terminal tab.
3. Wait 10 seconds, then run `pgrep -fl "bin/board watch"` and `pgrep -fl "tick loop"` again.

**Expected:** both print nothing. If you started `tick loop`, it is gone too, and no `claude -p` agent process from the factory is left (`pgrep -fl "claude -p"`).

## UAT-07: A second session keeps the board

1. Start `/factory` in two terminals on the same project. Both print the same board link.
2. Close the first terminal. Wait 10 seconds.

**Expected:** the board still answers. Close the second terminal and it ends within 10 seconds.

## Sign-off

| Case | Pass / Fail | Notes |
|---|---|---|
| UAT-01 | | |
| UAT-02 | | |
| UAT-03 | | |
| UAT-04 | | |
| UAT-05 | | |
| UAT-06 | | |
| UAT-07 | | |

Tester: ______  Date: ______  Approved: yes / no

Already checked by me, so you can skip them if short on time: the tests (426 passing); UAT-03, UAT-05 and UAT-05b in a real browser; and UAT-06 with a real headless `claude -p` that started the board and was then sent SIGINT (the board ended 9 seconds later, nothing left running). Not checked: an interactive `claude` session (the headless one is the same binary but not the same screen), UAT-07 (two sessions), and any `opencode` or `kiro` session.
