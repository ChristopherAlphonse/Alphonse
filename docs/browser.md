# Browser internals

The wire contract between the CLI, the bridge and the extension is in [Browser bridge protocol](browser-protocol.md).

```
agent → browse.ts (CLI) → bridge (127.0.0.1:9223) → extension → a tab in the "Agent" group
```

## How the browser is controlled

The extension uses Chrome's own `chrome.debugger` extension API, which speaks the Chrome DevTools Protocol (CDP) to a tab. It requests the `debugger` permission in `browser/extension/manifest.json`. No browser-automation library is involved: not Playwright, not Puppeteer, and no browser is launched. The extension attaches to tabs in your already-running Chrome, so the agent uses your signed-in sessions. [Agents drive your own Chrome](decisions.md#agents-drive-your-own-chrome) explains why. [The CLI reaches Chrome through a bridge and an extension](decisions.md#the-cli-reaches-chrome-through-a-bridge-and-an-extension) explains why there are three parts.

| Step    | Call                                                                                                          | Where in `background.js`    |
| ------- | ------------------------------------------------------------------------------------------------------------- | --------------------------- |
| Attach  | `chrome.debugger.attach({ tabId }, "1.3")`, then `<domain>.enable` for `Runtime`, `Network`, `Log` and `Page` | `attach`                    |
| Command | `chrome.debugger.sendCommand({ tabId }, method, params)`                                                      | the `cdp` op, after `guard` |
| Events  | `chrome.debugger.onEvent`, slimmed and sent to the bridge                                                     | `FORWARD`                   |
| Detach  | `chrome.debugger.onDetach` forgets the tab                                                                    | listener under `attach`     |

Only a tab in the "Agent" group is attached, and Chrome shows a warning bar in every window of the profile while an extension is attached ([chrome.debugger](https://developer.chrome.com/docs/extensions/reference/api/debugger)). Chrome supports `chrome.debugger` only on a best‑effort basis for developer‑facing debugging extensions, and says CDP may change without notice ([DevTools Protocol](https://chromedevtools.github.io/devtools-protocol/#extension)). `attach` tolerates an "already attached" error from Chrome and carries on.

### What an agent can send

The `cdp` op does not pass arbitrary CDP. `guard` in `browser/extension/policy.js` refuses any method not in `ALLOWED_METHODS`:

| Method                               | Used for                                              |
| ------------------------------------ | ----------------------------------------------------- |
| `Page.navigate`                      | navigating                                            |
| `Page.captureScreenshot`             | screenshots                                           |
| `Page.handleJavaScriptDialog`        | answering page dialogs                                |
| `Runtime.evaluate`                   | reading and acting on the page                        |
| `Input.dispatchMouseEvent`           | mouse input                                           |
| `Input.dispatchKeyEvent`             | key input                                             |
| `Input.insertText`                   | inserting text                                        |
| `Emulation.setDeviceMetricsOverride` | viewport size                                         |
| `DOM.setFileInputFiles`              | uploads, limited to the folders you list in the rules |

`Runtime.evaluate` accepts only `expression`, `awaitPromise`, `returnByValue` and `silent`, may not target another frame, and passes the script guard unless you turn it off. Cookies, storage, downloads, response bodies and everything else in CDP are unreachable through `cdp`.

The extension sends a few other CDP methods itself, which an agent cannot ask for directly: `DOM.getDocument` and `DOM.querySelector` (handoff conditions and selector checks), `Page.getFrameTree` and `Page.createIsolatedWorld` (`frames`, `frameEval`), `Network.getResponseBody` (`body`), and `Page.addScriptToEvaluateOnNewDocument` (the handoff card). Each runs behind its own rule and site check.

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
| `browser/scripts/client/marks.ts`       | the page script that draws marks and their corner panel   |
| `browser/scripts/client/changes.ts`     | page fingerprints, and the diff behind `changes`          |
| `browser/scripts/client/tour.ts`        | the walkthrough page script and where it resumes          |
| `browser/scripts/client/agent.ts`       | works out which agent is calling, for the pill            |
| `browser/scripts/shared/config.ts`      | every port, timeout and limit                             |
| `browser/extension/background.js`       | service worker: tab group, DevTools relay, download block |
| `browser/extension/policy.js`           | what the extension refuses, whatever the CLI asks         |
| `browser/extension/sites.js`            | one site entry: host, `*.host`, or `host/path`            |
| `browser/extension/handoff.js`          | which agent has the turn, and when a page says it is done |
| `browser/extension/handoff-card.js`     | the "Your turn" card, drawn on every page of a handoff    |
| `browser/extension/describe.js`         | names an element by its label, never by what is typed     |
| `browser/extension/audit.js`            | the last 200 commands, with their DevTools calls folded   |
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

## Handoff

The extension owns everything the user sees during a handoff, because a page load wipes anything a command drew. It registers the card with `Page.addScriptToEvaluateOnNewDocument`, draws it on the current page, and sets the WAIT badge and the icon title again on each `tabs.onUpdated`, since Chrome clears a tab's badge on a cross-site navigation. The card is a closed shadow root, so page styles cannot hide it.

`handoffStatus` also checks the page when the handoff has a condition. `--until-gone` counts only after the element has been seen, and reads presence with `DOM.querySelector`, so page scripts cannot fake it, and absence only once the tab has finished loading, so the blank document in the middle of a redirect does not end the handoff early. `--until-url` reads the tab's URL from Chrome.

Ending a handoff leaves a tombstone for `ICON_GRACE_MS`, so a late click on the icon is not read as "take back access". When the CLI's wait runs out, the handoff stays with the user; only a click, the page condition, closing the tab or `handoffEnd` ends it.

## Activity log

Each CLI command first sends an `intent` op naming the command and, with a target, the selector. The extension names the element with `describe.js`, logs one line, and folds the command's DevTools calls into it as `steps`. A refused or failed call still gets its own line. The CLI adds a `failed:` line when a command fails after its intent was logged.

## Marks, changes and tours

All three run as ordinary `Runtime.evaluate` scripts, so they pass the same script guard as `eval` and need no extension change. Each draws into a closed shadow root on `documentElement` with inline styles only, so page CSS cannot restyle it and a strict `style-src` cannot block it. Marks and tours redraw on `requestAnimationFrame`, so they follow scrolling, resizing and layout changes, and they put their host back if the page removes it.

`baseline` and `changes` fingerprint the page in one script. An element is recorded when it is visible and is a control, holds its own text, is media, has an id or test id, or has a background, border or shadow, up to `FINGERPRINT_ELEMENTS_MAX`. Each record has a key (tag, id, test id and own text or label, numbered when repeated), its structural path, its nearest recorded ancestor, its size and a fixed list of computed styles. Fields never contribute text. `diffPages` matches by key, then by path among what is left, so a button whose text changed is a change and not a removal and an addition. It drops styles a child only inherits from a changed parent, border colors while there is no border, size changes explained by a change inside the element, elements inside an added or removed one, and pure moves. Baselines are written to `BASELINE_DIR` with the token file's permissions.

A tour keeps its state in `window.__b_tour`, which a page load wipes. `tour` therefore stays running: it calls `tourWaitScript`, which returns as soon as the step changes, the target is clicked or the tour ends, so a click that navigates is reported before the old page goes. When the state is gone, `stepAfterNavigation` picks the step to redraw: the next one if the target was clicked, or if the current target is gone and the next is present; otherwise the same one.

## Develop

```sh
bun test browser
bun run check       # format, lint, types, tests
bun run ci:local    # the same checks on Linux in Docker
```

Reload the extension after changing `browser/extension/`. A CLI that sends an op the loaded extension does not know gets a refusal that says to reload it. `PROTOCOL_VERSION` in `config.ts` restarts a bridge left running from older code; raise it whenever the bridge's ops or fields change. Change the port in `browser/scripts/shared/config.ts` and `browser/extension/background.js` together.
