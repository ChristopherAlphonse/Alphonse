# Browser

One browser tool for Claude Code, Kiro and OpenCode. It drives your own signed-in Chrome through an extension, never a second browser or profile.

## Set up

```sh
bun browser/scripts/browse.ts launch
```

If the extension is missing, this opens `chrome://extensions` and copies the folder path. Turn on Developer mode, choose Load unpacked, paste the path. You do this once.

Then pair the extension with this computer, also once:

```sh
bun browser/scripts/browse.ts pair
```

It prints a code. Right-click the extension's icon, choose Options, enter the code and click Connect.

## Limit what agents may do

Right-click the extension's icon and choose **Open agent rules** to keep the rules in Chrome's side panel while you browse. They are also on the Options page. A change saves as you make it, applies to the agent's next command, and stays after you close windows or restart Chrome.

| Rule                       | What it does                                                                                                                                                                                        |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pause agent access         | Refuses every command until you turn it off.                                                                                                                                                        |
| HTTPS only                 | Refuses `http:` and `data:` pages.                                                                                                                                                                  |
| Allowed sites              | Only these hosts and their subdomains, or a path such as `example.com/app`. Empty allows every site.                                                                                                |
| Blocked sites              | Never these hosts or their subdomains. Wins over allowed sites.                                                                                                                                     |
| Block code-execution sites | Refuses online IDEs, code sandboxes, notebooks and cloud shells (the panel lists them). On by default.                                                                                              |
| Block new tabs             | The agent may only use tabs you put in the Agent group.                                                                                                                                             |
| Block clicks and typing    | Refuses simulated mouse and keyboard input.                                                                                                                                                         |
| Block screenshots          | Refuses page screenshots.                                                                                                                                                                           |
| Block downloads            | Cancels downloads that start right after an agent action. On by default.                                                                                                                            |
| Guard page scripts         | Refuses agent scripts that name cookies, storage, downloads, the clipboard or devices. Experimental: a determined script can get around it. On by default.                                          |
| Keep logs in Chrome        | Page console and network logs are not sent to the agent.                                                                                                                                            |
| Block response bodies      | The agent cannot read what a request returned. Off lets `browse body` read it, only from sites that pass your rules. On by default.                                                                 |
| Block frames               | The agent cannot list or script embedded frames. Off lets `browse frames` and `frame-eval` work, in an isolated world, on frames whose site passes your rules. On by default.                       |
| Block file uploads         | The agent cannot put files from this computer into a page. Off lets `browse upload` fill a file input, only with files inside Upload folders and only on pages that pass your rules. On by default. |
| Upload folders             | Absolute folders `browse upload` may read from, subfolders included. Empty allows none. Use a folder with only files you are happy to share and no links to other places.                           |
| Block popups               | Popups opened from an Agent tab do not join the agent. Off also needs Block new tabs off. On by default.                                                                                            |

**Apply maximum security** turns on every rule except pause. Add your allowed sites as well.

The **Activity** list shows the last 200 agent commands, one line each, naming what the agent did and to which element, such as `click button "Sign in"` or `type 12 characters into input[email] "Email"`, with the site and whether it was allowed or blocked. A command that fails adds a `failed:` line with the reason. It never records typed text, field values or scripts. It is kept in this browser profile, so anyone who can use the profile can clear it.

On a managed machine, an administrator can set any of these through Chrome policy, using the keys in `managed_schema.json` (`paused`, `allowedSites`, `blockedSites`, `httpsOnly`, `blockCodeSites`, `blockNewTabs`, `blockInput`, `blockScreenshots`, `blockDownloads`, `guardScripts`, `blockLogs`, `blockResponseBodies`, `blockFrames`, `blockPopups`, `blockUploads`, `uploadFolders`). Those values win over the panel and show as Managed.

## Use

Agents see only tabs in the blue "Agent" group. Click the extension icon on a tab to grant or take back access.

While an agent works, the page shows a cursor on the element it is about to use, a label naming it, and a ring around it.

When a page needs you, such as a sign-in, a 2FA prompt or a payment, the agent hands the tab to you. A card in the corner and a WAIT badge on the extension icon stay until you are done, even when the page reloads or redirects. After a sign-in the agent carries on by itself; otherwise click the extension icon. A click in the first seconds after it carries on is ignored, so it never takes the tab away from the agent by mistake.

Ask the agent **what changed on this page** while reviewing a UI change: it outlines each changed element, points an arrow at it with a short note such as "button is now blue and bigger", and lists the changes in a corner panel. Click a line in the panel to scroll to that element; close the panel to remove the marks.

Ask the agent to **show you how to do something** on a page: it dims the page around the control to use, explains the step in a card, and moves on when you click that control or Next. The walkthrough carries on across page loads. Press Escape or close the card to stop.

```sh
bun browser/scripts/browse.ts open https://example.com   # prints a tab id
bun browser/scripts/browse.ts snapshot <tab>
```

Every command is in [SKILL.md](SKILL.md).

## Stop and remove

- **Stop the bridge:** `bun browser/scripts/browse.ts stop`. The extension then shows the bridge as disconnected, and the next command starts it again.
- **Unpair:** `bun browser/scripts/browse.ts pair --revoke` deletes the shared pairing key.
- **Remove the extension:** remove it from `chrome://extensions`. A remove also deletes its rules and activity list from that Chrome profile; the agent rules live only there.
- **Remove local state:** `rm -rf ~/.cache/browse` (or `$BROWSE_STATE`). That folder holds the bridge token, the pairing key and the bridge PID file.
- **Remove the skill links:** delete the `browser` symlink in your CLI's skills folder (`~/.claude/skills`, `~/.config/opencode/skills` or `~/.kiro/skills`).
- **Env settings:** `BROWSE_STATE` changes the state folder, `BROWSE_BRIDGE_PORT` changes the bridge port (default 9223), and `BROWSE_AGENT` sets the overlay agent name.
