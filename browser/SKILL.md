---
name: browser
description: Drive the user's real, signed-in Chrome from the shell through a small extension, so Claude Code, Kiro and OpenCode share the same browser abilities without an MCP server. Use to open pages, read text, click, type, run page JS, read console and network, upload files, or take screenshots.
---

# Browser

`alphonse/browser/scripts/browse.ts` drives the Chrome the user is already using, with their own profile and sign-ins. It never starts another Chrome. Run it with `bun`. Shorthand below: `browse` = `bun alphonse/browser/scripts/browse.ts`.

Path: `browse` (CLI) → local bridge (starts itself) → extension in the user's Chrome → DevTools on a granted tab.

## One-time setup (the user)

Skill links for Claude Code, Kiro and OpenCode are created by `browser/scripts/install`, which the root `scripts/link-agents` runs every session and git pull. Chrome does not let a script load an extension, so the one manual step is: `browse launch` opens the extensions page in your Chrome and copies the folder path; turn on Developer mode, Load unpacked, paste it. After the extension's code changes, press its reload button once.

## Loop

1. `browse launch` reports whether the extension is connected. If not, give the user the setup above. Do not work around it with another browser.
2. The agent sees only tabs in the orange "Agent" tab group. The user clicks the extension icon on a tab to grant it (click again, or drag the tab out of the group, to take it back). Tabs from `open` join the group on their own. Chrome shows a "debugging this browser" bar on granted tabs; that is expected.
3. `browse open URL` prints a tab id. Every later command takes it as `TAB`.
4. Look: `snapshot TAB` lists clickable and typeable elements as `@1 button "Save"`. `find TAB TEXT` filters that list. `text TAB` reads the page text. Prefer these to `shot`.
5. Act with `@N` refs (stable until the page reloads) or CSS selectors: `click TAB @3` · `type TAB @4 "text"` · `key TAB Enter` · `scroll TAB down|up|top|bottom|SELECTOR` · `wait TAB SELECTOR|MS` · `upload TAB SELECTOR FILE` · `goto TAB URL` · `eval TAB JS` · `resize TAB W H`
6. Debug: `console TAB [REGEX]` and `network TAB [REGEX]` return the last 100 lines. `shot TAB FILE` saves a PNG (`--overlay` keeps the cue in it).
7. `tabs` lists granted tabs, `close TAB` closes one.

Clicks and keys are real input events. Each action shows a glow border, an "Agent is working here" pill, and a labelled cursor moving to the target; it fades 4 seconds after the last command.

## Rules

- Ask before submitting forms, deleting, paying, or changing an account. The sign-ins are the user's own.
- Dialogs are answered for you and logged in `console`: `alert` and `beforeunload` are accepted, `confirm` and `prompt` are dismissed.
- Env: `BROWSE_STATE` (token, events, pid), `BROWSE_BRIDGE_PORT` (default 9223; the extension has the same number, change both together).
- The bridge listens on 127.0.0.1 only, refuses any request that carries a browser Origin or a wrong Host, and needs the token in `bridge.token` (mode 600). Do not loosen that: otherwise a web page could drive the user's signed-in browser.

## Limits

- The extension cannot open `chrome://` pages or the web store.
- Clicks and refs do not reach inside iframes. Use `eval` there.
- Network lines carry method, status and URL only, no bodies or headers.
