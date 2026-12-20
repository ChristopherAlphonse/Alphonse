# Browser skill

The browser skill lets agents use tabs in your own signed‑in Chrome, so they can check a deployed page, read a dashboard behind single sign‑on (SSO) or test a local app. Kiro loads it as a skill from `~/.kiro/skills/browser`. This page covers why agents need your browser, how the skill reaches it, how to set it up and use it, and what keeps it safe. The code lives in `browser/`.

## Why agents need your browser

A headless browser starts with no sessions, so it can’t open anything behind your sign‑in. Giving an agent a copy of your browser profile would hand over every session you have. The browser skill sits between those two: the agent works in your real Chrome, but only in tabs you give it, and you handle sign‑in yourself.

## How a command reaches a tab

Each agent command passes through four parts before it touches a page.

```text
agent → browse.ts (CLI) → bridge on 127.0.0.1:9223 → Chrome extension → tabs in the blue “Agent” group
```

The agent runs `bun browser/scripts/browse.ts`. That command talks to a local bridge, the bridge talks to the Chrome extension over a WebSocket, and the extension drives the tab through the Chrome DevTools protocol, using Chrome's own `chrome.debugger` API and no automation library such as Playwright ([how](browser.md#how-the-browser-is-controlled)). The agent sees only tabs in the “Agent” tab group, and clicking the extension icon on a tab grants or takes back access.

When a page needs you, such as a sign‑in, a two‑factor prompt or a payment, the agent hands the tab to you. A card in the corner and a WAIT badge on the extension icon stay until you’re done, even across reloads and redirects.

## Set up the extension

You load the extension and pair it once per Chrome profile. Run these from the Alphonse folder.

First, start the bridge. If the extension is missing, this opens `chrome://extensions` and copies the extension folder path.

```bash
bun browser/scripts/browse.ts launch
```

In Chrome, turn on **Developer mode**, click **Load unpacked** and paste the path. Then pair the extension with this computer:

```bash
bun browser/scripts/browse.ts pair
```

It prints a code that works once, for 10 minutes. Right‑click the extension icon, choose **Options**, enter the code and click **Connect**.

To unpair later:

```bash
bun browser/scripts/browse.ts pair --revoke
```

## Use it

Agents call the tool themselves once the skill is loaded. You can run the same commands to see what an agent sees.

```bash
bun browser/scripts/browse.ts open https://example.com
bun browser/scripts/browse.ts snapshot 123
```

`open` prints a tab id, which `snapshot` and the other commands take. While an agent works, the page shows a cursor on the element it’s about to use, a label naming it and a ring around it.

To limit what agents may do, right‑click the extension icon and choose **Open agent rules**. You can pause all access, allow or block sites, require HTTPS, and block clicks, screenshots, downloads, uploads and more. `browser/README.md` lists every rule and its default.

## How it stays safe

The design goal is that browser access can never turn into code running on your machine. The full threat model is in [Browser tool security model](browser-security.md), and `browser/scripts/test/security.test.ts` and `attack.e2e.test.ts` test it.

- Web pages can’t talk to the extension. It has no content scripts, no `externally_connectable`, no web‑accessible resources and no `runtime.onMessage` listener.
- The extension can’t run injected code. Its Content Security Policy (CSP) is `script-src 'self'; object-src 'self'`, it has no `scripting` permission, and it uses no `eval`, `Function`, string timers or WebAssembly.
- The bridge only accepts the extension’s WebSocket from the fixed extension origin, and refuses any request that carries a browser `Origin`. CLI calls need a bearer token, a random UUID kept in a `0600` file. The bridge accepts only known operations with typed fields, and refuses to run as root or with a Windows High or System integrity token.
- The extension and the bridge pair once with a short code, then prove a shared key to each other on every connection. [The browser pairs with a one‑time code](decisions.md#the-browser-pairs-with-a-one-time-code) explains why.
- An agent can’t relax its own rules, because the bridge protocol has no settings operation. On a managed machine, an administrator can lock the rules through Chrome policy (`managed_schema.json`).
- The activity log keeps the last 200 commands. It names elements by their label and never records typed text.

## Related pages

- [Browser internals](browser.md): every file in `browser/` and what it does.
- [Browser tool security model](browser-security.md): the threat model and each control.
- [Agents drive your own Chrome](decisions.md#agents-drive-your-own-chrome): the trade‑offs of this design.
