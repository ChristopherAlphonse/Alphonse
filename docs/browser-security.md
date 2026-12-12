# Browser tool security model

Objective: an agent using the browser tool can never turn browser access into code execution, package installation or access to the local machine. The browser itself is on the network; what is kept offline is the tool's code and every path from a web page to Windows.

`browser/scripts/test/security.test.ts` checks each rule below against the shipped files, and `browser/scripts/test/attack.e2e.test.ts` attacks a running bridge and the real extension code. Both run in `bun run check`.

## What enforces each rule

| Rule                                            | Enforced by                                                                                                                                   | Test                             |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| No remote executable dependency                 | Extension imports only its own files; HTML loads only local scripts                                                                           | security: supply chain           |
| No remote or computed imports                   | Every import is relative, `node:` or `bun:`                                                                                                   | security: supply chain           |
| Extension talks only to the bridge              | Its only `fetch` and `WebSocket` go to `127.0.0.1`                                                                                            | security: supply chain           |
| Pinned build dependencies                       | Exact versions in `package.json`; CI runs `bun install --frozen-lockfile`                                                                     | security: supply chain           |
| No eval, `Function`, string timers, WebAssembly | None in the extension or the controller                                                                                                       | security: no code execution      |
| Only the extension's own scripts run in it      | Manifest CSP `script-src 'self'; object-src 'self'`                                                                                           | security: no code execution      |
| Agent code never runs inside the extension      | No `scripting` permission, no `chrome.scripting`                                                                                              | security: no code execution      |
| No agent-controlled processes                   | Processes start only from a fixed list (`ps`, `open`, `pbcopy`, Bun itself, `whoami.exe` by full path); none from the extension or the bridge | security: no path to the machine |
| No package installs at run time                 | No install commands anywhere in the tool                                                                                                      | security: no path to the machine |
| No host access or credentials                   | Permission allowlist; no host, cookie or native-messaging permissions                                                                         | security: no path to the machine |
| Never elevated                                  | The bridge refuses a High or System integrity token (Windows) or root; an unreadable token counts as elevated                                 | security: no path to the machine |
| Pages cannot drive the extension                | No content scripts, `externally_connectable`, web-accessible resources or `runtime.onMessage*`                                                | security: web pages              |
| Downloads never run                             | Blocked by default and cancelled; the extension never opens one                                                                               | security: web pages              |
| Strict command schema                           | The bridge accepts only known ops, each with only its own well-typed fields                                                                   | security: web pages; attack e2e  |
| Only the paired extension and bridge talk       | Pairing key, fixed extension ID, mutual proof per connection                                                                                  | attack e2e                       |

Page scripts from `browse eval` run in the web page, as the page would, never in the extension or on the machine. The extension's script guard limits them further (no cookies, storage or downloads).

## Not enforced by code: set up on the machine

These need the user or an administrator and are not checked by the tests.

- Run the agent and bridge from a standard Windows account, never an elevated terminal (the bridge refuses elevation, but a separate account also keeps it away from your development files and credentials).
- Keep the Chrome profile the agent uses free of privileged development or admin sessions.
- For operating-system enforcement against unexpected programs, use Windows App Control for Business. A firewall rule alone does not sandbox a process running as you.

## Known limits

- Bare program names resolve through PATH only (Bun does not search the current folder; tested with a planted `ps.exe`). `whoami.exe` is still called by full path because under Git Bash a bare `whoami` is GNU coreutils, and its answer gates a security check.
- The page-script guard is a filter, not a sandbox; the exact rules are the method allowlist, navigation schemes, site rules and download blocking.
- Agent navigation to `localhost` and private addresses is allowed, so an agent can test local apps. Block it with the extension's blocked-sites rule where that matters.
