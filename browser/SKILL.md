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

It drives the user's own Chrome, never another one: CLI, then a local bridge (starts itself), then the extension, then a granted tab.

## Setup (once, by the user)

`browse launch` opens the extensions page in Chrome and copies the folder path. Turn on Developer mode, Load unpacked, paste it. Reload the extension after its code changes.

Then pair once: `browse pair` prints a one-time code (10 minutes). Right-click the extension's icon, Options, enter the code, Connect. The extension and the bridge then trust only each other: a program that takes the bridge's port, or another extension, cannot drive the browser. `browse pair --revoke` unpairs. If `launch` says no browser is paired, give the user these steps. Skill links for each agent come from `browser/scripts/install`, which the root `scripts/link-agents` runs.

If `browse launch` says the extension is not connected, give the user these steps. Do not use another browser.

## Use

- **Access.** The agent sees only tabs in the blue "Agent" group. The user clicks the extension icon on a tab to grant or take back access. Tabs from `open` join the group themselves. Chrome shows a "debugging this browser" bar on granted tabs.
- `open URL` prints a tab id. Every other command takes it as `TAB`.
- **Read.** `text TAB`, `snapshot TAB` (clickable elements as `@1 button "Save"`), `find TAB TEXT`.
- **Act.** `click TAB @3`, `type TAB @4 "text"`, `key TAB Enter`, `scroll TAB down|up|top|bottom|SEL`, `wait TAB SEL|MS`, `goto TAB URL`, `eval TAB JS`, `resize TAB W H`. `@N` refs hold until the page reloads. CSS selectors work too.
- **Fill a form.** `fill TAB @1 "Ada" @3 ada@example.com @7 on @8 off`: pairs of field and value in one call. Text fields are typed, checkboxes and radios clicked (`on`/`off`); a `<select>` or other field is refused. It prints field names, never values. The `blockInput` rule stops it like `type`.
- **Debug.** `console TAB [REGEX]` and `network TAB [REGEX]` (last 100 lines), `shot TAB FILE [--overlay]`. Read the `shot` file only after the command returns, never in parallel with it.
- `tabs` lists granted tabs. `close TAB` closes one.
- **Upload.** `upload TAB SEL|@N FILE...` puts local files into a file input, e.g. a picture into a Confluence page. It is refused until the user turns off Block file uploads and lists the file's folder under upload folders; `browse rules` shows both. Find the input first (`eval TAB 'document.querySelectorAll("input[type=file]").length'`; many editors only add it after you open their "insert file" dialog), then upload. It sets the input's files and fires its change event; the page does the rest. Never copy a file into an upload folder to get around the rule: ask the user.
- **Hand off.** `handoff TAB "what to do"` shows the user a card and waits (10 minutes, `--timeout S`) until they click the extension icon. It prints `continued`, or fails if they close the tab or time runs out. While it waits, every other command on that tab is refused.
- **Bot checks.** After `open` and `goto`, a line on stderr starting `warning:` names a captcha, a bot check or a block page. A check that clears by itself is waited out first.

While a command runs, the page shows a glow, a pill naming the agent, and a labelled cursor. `BROWSE_AGENT` overrides the name.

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
- Every command is recorded in the extension's activity log (action and site, never page or typed text), which the user can read.

## Limits

- Clicks and `@N` refs do not reach inside iframes. Use `eval`.
- Network lines show method, status and URL only.
