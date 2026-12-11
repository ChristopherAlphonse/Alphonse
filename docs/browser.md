# Browser internals

```
agent → browse.ts (CLI) → bridge (127.0.0.1:9223) → extension → a tab in the "Agent" group
```

## Layout

| Path                                    | Role                                                      |
| --------------------------------------- | --------------------------------------------------------- |
| `browser/scripts/browse.ts`             | the CLI                                                   |
| `browser/scripts/bridge.ts`             | local relay between the CLI and the extension             |
| `browser/scripts/events.ts`             | console and network lines from DevTools events            |
| `browser/scripts/page.ts`               | scripts that run inside the page, including the overlay   |
| `browser/scripts/agent.ts`              | works out which agent is calling, for the pill            |
| `browser/scripts/config.ts`             | every port, timeout and limit                             |
| `browser/extension/background.js`       | service worker: tab group, DevTools relay, download block |
| `browser/extension/policy.js`           | what the extension refuses, whatever the CLI asks         |
| `browser/extension/options.html`        | the options page: pairing and agent rules                 |
| `browser/extension/options.js`          | reads and writes the rules in `chrome.storage.local`      |
| `browser/extension/managed_schema.json` | the Chrome policy keys an administrator can set           |
| `browser/extension/icons/`              | `render.ts` draws the PNGs from `icon.svg`                |

Skill links for each agent come from `browser/scripts/install`.

## Agent rules

Rules are stored in `chrome.storage.local`, edited only on the options page. `background.js` reads them on every command, so a change takes effect on the next one. Chrome managed policy wins over the page, and a locked key is disabled there. The bridge protocol has no settings operation, so an agent can never relax the rules that constrain it.

## Develop

```sh
bun test browser
bun run check       # format, lint, types, tests
bun run ci:local    # the same checks on Linux in Docker
```

Reload the extension after changing `browser/extension/`. Change the port in `browser/scripts/config.ts` and `browser/extension/background.js` together.
