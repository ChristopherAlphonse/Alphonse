# Browser internals

```
agent → browse.ts (CLI) → bridge (127.0.0.1:9223) → extension → a tab in the "Agent" group
```

## Layout

| Path                                    | Role                                                      |
| --------------------------------------- | --------------------------------------------------------- |
| `browser/scripts/browse.ts`             | the CLI entry: picks the command and prints its output    |
| `browser/scripts/cli/commands.ts`       | one handler per CLI command                               |
| `browser/scripts/cli/args.ts`           | the usage text and argument checks                        |
| `browser/scripts/client/client.ts`      | bridge calls and DevTools sessions                        |
| `browser/scripts/client/tab.ts`         | page waits, clicks, challenge warnings, the overlay       |
| `browser/scripts/client/startup.ts`     | starts the bridge and guides the extension setup          |
| `browser/scripts/cli/format.ts`         | turns bridge answers into the text a command prints       |
| `browser/scripts/bridge/bridge.ts`      | local relay between the CLI and the extension             |
| `browser/scripts/bridge/events.ts`      | console and network lines from DevTools events            |
| `browser/scripts/client/page.ts`        | scripts that run inside the page, including the overlay   |
| `browser/scripts/client/agent.ts`       | works out which agent is calling, for the pill            |
| `browser/scripts/shared/config.ts`      | every port, timeout and limit                             |
| `browser/extension/background.js`       | service worker: tab group, DevTools relay, download block |
| `browser/extension/policy.js`           | what the extension refuses, whatever the CLI asks         |
| `browser/extension/sites.js`            | one site entry: host, `*.host`, or `host/path`            |
| `browser/extension/handoff.js`          | which agent has the turn, tracked in session storage      |
| `browser/extension/audit.js`            | the last 200 actions, with repeats folded into one line   |
| `browser/extension/pairing.js`          | the key exchange that pairs the bridge and the extension  |
| `browser/extension/options.html`        | the options page: pairing and agent rules                 |
| `browser/extension/options.css`         | the options page styles                                   |
| `browser/extension/options.js`          | reads and writes the rules in `chrome.storage.local`      |
| `browser/extension/managed_schema.json` | the Chrome policy keys an administrator can set           |
| `browser/extension/icons/`              | `render.ts` draws the PNGs from `icon.svg`                |

Skill links for each agent come from `browser/scripts/install`.

## Agent rules

Rules are stored in `chrome.storage.local`, edited only on the options page. `background.js` reads them on every command, so a change takes effect on the next one. Chrome managed policy wins over the page, and a locked key is disabled there. The bridge protocol has no settings operation, so an agent can never relax the rules that constrain it.

Every switch is a restriction, so on is stricter. By default, code-execution sites, downloads and guarded scripts are refused; the other restrictions start off. Site lists start empty, which allows every site until the user fills them. A site entry covers its subdomains and may include a path (`example.com/app`). `blockCodeSites` refuses a built-in list of online IDEs and cloud shells, so a new or self-hosted one is not on it: an allow list is the only guarantee. The script guard is a best effort, and `Runtime.evaluate` is refused when it targets another frame, whose origin the tab URL does not describe.

## Develop

```sh
bun test browser
bun run check       # format, lint, types, tests
bun run ci:local    # the same checks on Linux in Docker
```

Reload the extension after changing `browser/extension/`. Change the port in `browser/scripts/shared/config.ts` and `browser/extension/background.js` together.
