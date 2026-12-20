---
name: browser
description: Drive the user's own signed-in Chrome from the shell, so Claude Code, Kiro and OpenCode share one browser tool. Open pages, read, click, type, screenshot.
---

# Browser

`browse` is `bun <skill folder>/scripts/browse.ts`. Use the row for your CLI, or the repo row inside this repo:

| CLI       | Command                                                   |
| --------- | --------------------------------------------------------- |
| claude    | `bun ~/.claude/skills/browser/scripts/browse.ts`          |
| kiro      | `bun ~/.kiro/skills/browser/scripts/browse.ts`            |
| opencode  | `bun ~/.config/opencode/skills/browser/scripts/browse.ts` |
| repo root | `bun browser/scripts/browse.ts`                           |

It drives the user's own Chrome, never another one: CLI, then a local bridge (starts itself; `browse stop` ends it), then the extension, then a granted tab.

## Setup (once, by the user)

`browse launch` opens the extensions page in Chrome and copies the folder path. Turn on Developer mode, Load unpacked, paste it. Reload the extension after its code changes.

Then pair once: `browse pair` prints a one-time code (10 minutes). Right-click the extension's icon, Options, enter the code, Connect. The extension and the bridge then trust only each other: a program that takes the bridge's port, or another extension, cannot drive the browser. `browse pair --revoke` unpairs. If `launch` says no browser is paired, give the user these steps. Skill links for each agent come from `browser/scripts/install`, which the root `scripts/link-agents` runs.

If `browse launch` says the extension is not connected, give the user these steps. Do not use another browser.

## Use

- **Access.** The agent sees only tabs in the blue "Agent" group. The user clicks the extension icon on a tab to grant or take back access. Tabs from `open` join the group themselves. Chrome shows a "debugging this browser" bar on granted tabs.
- `open URL` prints a tab id. Every other command takes it as `TAB`.
- **Read.** `text TAB` (stops at 6000 characters; `--max N` for more), `snapshot TAB` (clickable elements as `@1 button "Save"`), `find TAB TEXT`. Snapshots name fields by their label and never print what is typed in them.
- **Act.** `click TAB @3`, `type TAB @4 "text"`, `key TAB Enter`, `scroll TAB down|up|top|bottom|SEL`, `wait TAB SEL|MS`, `goto TAB URL`, `eval TAB JS`, `resize TAB W H`. `@N` refs hold until the page reloads. CSS selectors work too. Each prints what it acted on, such as `clicked @3 button "Save"`.
- **Clicks land where a person's would.** `click` refuses an element that something else covers (a cookie banner, a dialog) and names the cover: deal with that first. It also refuses an element that takes no space; click its label or the control drawn in its place.
- **Fill a form.** `fill TAB @1 "Ada" @3 ada@example.com @7 on @8 off`: pairs of field and value in one call. Text fields are typed, checkboxes and radios clicked (`on`/`off`); a `<select>` or other field is refused. It prints field names, never values. The `blockInput` rule stops it like `type`.
- **Debug.** `console TAB [REGEX]` and `network TAB [REGEX]` (last 100 lines), `shot TAB FILE [--overlay] [--full]`. `shot` saves a PNG at page size, at most 1280 pixels wide, a quarter of the pixels of a high-density screen; `--full` keeps screen resolution. Read the `shot` file only after the command returns, never in parallel with it.
- `tabs` lists granted tabs. `close TAB` closes one.
- **Upload.** `upload TAB SEL|@N FILE...` puts local files into a file input, e.g. a picture into a Confluence page. It is refused until the user turns off Block file uploads and lists the file's folder under upload folders; `browse rules` shows both. Find the input first (`eval TAB 'document.querySelectorAll("input[type=file]").length'`; many editors only add it after you open their "insert file" dialog), then upload. It sets the input's files and fires its change event; the page does the rest. Never copy a file into an upload folder to get around the rule: ask the user.
- **Hand off.** `handoff TAB "what to do" [--login | --until-gone SEL] [--until-url TEXT]` gives the tab to the user with a card and a WAIT badge, both kept through page loads and redirects, and waits. It prints `continued` once they click the extension icon, or by itself when the page shows they are done: `--login` waits for the password field to show and then go, `--until-gone SEL` does the same for any element, `--until-url TEXT` waits for the address to contain TEXT. Use `--login` for every sign-in. While it waits, every other command on that tab is refused, and the wait itself costs no tokens.
- **Long waits.** `handoff` waits 9 minutes (`--timeout S`). If that runs out, or your shell stops the command, the tab stays with the user: run `handoff-wait TAB` to keep waiting. Never take the tab back while the user may be typing a password.

  | CLI         | Running `handoff`                                                                                 |
  | ----------- | ------------------------------------------------------------------------------------------------- |
  | Claude Code | Give the Bash call `timeout: 600000`; its default stops a command after 2 minutes.                |
  | Kiro        | Run it as is. Kiro documents no shell time limit, and it has let a handoff run the full wait.     |
  | OpenCode    | Run it as is. If its shell stops the command first, `handoff-wait TAB` picks up the same handoff. |

- **Fewer calls, fewer tokens.** Every command is one round trip for you. Chain steps with `do TAB STEP -- STEP ...`, for example `do 12 fill @1 ada@example.com -- click @5 --snap`: it stops at the first failing step and reports which. Add `--snap` to `goto`, `click`, `type`, `fill`, `key`, `scroll` or `upload` to get the page title, URL and fresh `@N` refs in the same call. Prefer `snapshot`, `find` and `text` to `shot`: text is cheaper and exact.
- **Bot checks.** After `open` and `goto`, a line on stderr starting `warning:` names a captcha, a bot check or a block page. A check that clears by itself is waited out first.

## Show the user

- **Mark what changed.** `mark TAB TARGET NOTE [TARGET NOTE ...]` outlines each target with a number, draws an arrow to a callout holding NOTE, and lists every mark in a corner panel the user can click to scroll to one. TARGET is a selector, `@N`, `text:WORDS` (the smallest visible control, or else text, that contains WORDS) or `-` (listed in the panel only, for something no longer on the page). A NOTE starting `added:` or `removed:` is drawn green or red; any other is orange. `--title T` names the panel. Marks follow scrolling and stay until `mark TAB --clear`, the user closes the panel, or the page loads again. `shot` keeps them, so the picture can go in a review.
- **Find what changed.** `baseline TAB [NAME]` records the visible page: each control, text, image and styled box, with its size and computed style, never what is typed in a field. Later, on the changed page, `changes TAB [NAME]` lists what was added, removed or changed (text, colors, fonts, borders, padding, size) and marks it on the page; `--no-mark` only lists it. The name defaults to `before`, and baselines live in `BROWSE_STATE`. Elements that only moved are left out, and so is a parent that only grew because of a change inside it.
- **"What changed on this page?"** For a pull request: open the page as it was (the deployed site, or the app run from the base branch), `baseline TAB`, then load the pull request's version in the same tab size (its preview, or the app after switching branch) and run `changes TAB`. Read the pull request's diff as well, then redraw with `mark` in plain words where the computed list is not obvious, such as `mark TAB @4 "Save is now the primary blue button, and bigger"`. Without a before page, read the diff, find each touched element with `find`, and `mark` it.
- **Walk the user through a task.** `tour TAB [--title T] TARGET NOTE [TARGET NOTE ...]` dims the page around each step's target, pulses a ring on it, and shows a card with the step's NOTE, "Step 2 of 4", Back, Next and close. Clicking the target or Next moves on; Escape or close ends it. Find the steps first (`snapshot`, `find`, or by doing the task yourself on a copy of the page), then write one short, imperative NOTE per step. Use `text:WORDS` or a CSS selector for steps on pages not loaded yet, since `@N` refs do not survive a page load. A step whose target is not on the page yet waits for it; `-` shows a card without a target.
- **Tours wait for the user.** `tour` returns when they finish (`finished: ...`), close it (`closed: ... at step K of N`) or after 9 minutes (`--timeout S`). It keeps the tour through page loads, moving to the next step when the click on the target loaded the page. If it runs out, the tour stays on the page but no longer follows page loads: run the same `tour` with `--start K` to keep following it. `tour-end TAB` removes it.

  | CLI         | Running `tour`                                                                       |
  | ----------- | ------------------------------------------------------------------------------------ |
  | Claude Code | Give the Bash call `timeout: 600000`; its default stops a command after 2 minutes.   |
  | Kiro        | Run it as is. Kiro documents no shell time limit.                                    |
  | OpenCode    | Run it as is. If its shell stops the command first, rerun the tour with `--start K`. |

While a command runs, the page shows a glow, a pill naming the agent, a cursor on the target with a label naming it (`Clicking button "Save"`), and a ring around the exact element. `BROWSE_AGENT` overrides the name.

## Rules

- Ask before submitting forms, deleting, paying, or changing an account.
- Never type passwords or one-time codes, and never solve captchas. For a login, 2FA, payment or a `warning:` bot check, call `handoff` and continue when it returns. For a block page, stop and tell the user; do not retry in a loop.
- Alerts are accepted, confirms and prompts dismissed, all logged in `console`.
- Keep the bridge on 127.0.0.1, refusing browser Origins and wrong Hosts, behind the token in `bridge.token`, and the extension link behind the pairing key in `browser.key`. Loosening either lets a web page or another program drive the user's browser.
- Env: `BROWSE_AGENT`, `BROWSE_STATE`, `BROWSE_BRIDGE_PORT` (default 9223, change it in the extension too).

## Blocked on purpose

The extension enforces these for every agent, and editing repo files does not lift them. Tell the user instead of looking for a way around.

- No cookies, local or session storage, IndexedDB, or response bodies.
- No downloads: they are cancelled and logged as `[blocked]`.
- No `file:`, `chrome:`, `chrome-extension:`, `view-source:` or `javascript:` pages.
- No file upload, unless the user turns it on: `upload` needs Block file uploads off and the file inside one of the user's upload folders (see Upload).
- `eval` refuses scripts that touch cookies, storage, downloads, `eval`, `Function`, or computed `window`/`document` access. This filter is best effort. The other rules are exact.
- The user, or their administrator, can tighten more in the extension's rules: pause all access, allowed and blocked sites, HTTPS only, no code-execution sites (online IDEs, sandboxes, notebooks, cloud shells; refused by default), no new tabs (`open` fails: ask the user to grant a tab), no clicks or typing, no screenshots, and no `console`/`network` logs. The error starts with `blocked:` and names the rule. Run `browse rules` to see which rules are on. When the user allows them, `body TAB URL-PART` prints a response body, `frames TAB` lists frames and `frame-eval TAB FRAME JS` scripts one; each is refused by default and checks the site rules against the request's or frame's own site.
- Every command is recorded in the extension's activity log, which the user can read: one line per command naming what it acted on (`click button "Sign in"`, `type 12 characters into input[email] "Email"`), the site, and a `failed:` line when a command fails. It never records typed text, field values or scripts.

## Limits

- Clicks and `@N` refs do not reach inside iframes. Use `eval`.
- `--login` and `--until-gone` look at the top page only. For a sign-in inside a frame, use `--until-url` or let the user click the extension icon.
- Network lines show method, status and URL only.
