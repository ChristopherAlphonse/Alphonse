# Browser

One browser tool for Claude Code, Kiro and OpenCode. It drives your own signed-in Chrome through an extension, never a second browser or profile. Commands and rules for agents are in [SKILL.md](SKILL.md).

```
agent → browse.ts (CLI) → bridge (127.0.0.1:9223) → extension → a tab in the "Agent" group
```

## Set up

```sh
bun browser/scripts/browse.ts launch
```

It starts the bridge and, if the extension is missing, opens `chrome://extensions` and copies the folder path. Turn on Developer mode, choose Load unpacked, paste the path. Once only. Reload the extension after changing `extension/`.

Skill links for each agent come from `scripts/install`.

## Try it

```sh
bun browser/scripts/browse.ts open https://example.com   # prints a tab id
bun browser/scripts/browse.ts snapshot <tab>
```

## Layout

| Path                      | Role                                                      |
| ------------------------- | --------------------------------------------------------- |
| `scripts/browse.ts`       | the CLI                                                   |
| `scripts/bridge.ts`       | local relay between the CLI and the extension             |
| `scripts/events.ts`       | console and network lines from DevTools events            |
| `scripts/page.ts`         | scripts that run inside the page, including the overlay   |
| `scripts/agent.ts`        | works out which agent is calling, for the pill            |
| `scripts/config.ts`       | every port, timeout and limit                             |
| `extension/background.js` | service worker: tab group, DevTools relay, download block |
| `extension/policy.js`     | what the extension refuses, whatever the CLI asks         |
| `extension/icons/`        | `render.ts` draws the PNGs from `icon.svg`                |

## Develop

```sh
bun test browser
bun run check       # format, lint, types, tests
bun run ci:local    # the same checks on Linux in Docker
```

Change the port in `scripts/config.ts` and `extension/background.js` together.
