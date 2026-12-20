# Browser bridge protocol

The bridge is a local relay between the `browse.ts` CLI and the Chrome extension. This page is the wire contract: the transports, the handshake, every op with its fields, and how errors and events travel. [Browser internals](browser.md) covers the file layout and [how the browser is controlled](browser.md#how-the-browser-is-controlled); [Browser security](browser-security.md) covers why the rules exist.

```
browse.ts ──HTTP POST (bearer token)──▶ bridge ──WebSocket /ext──▶ extension ──▶ chrome.debugger
                                          ▲                            │
                                          └──── events, replies ◀──────┘
```

The code is `browser/scripts/bridge/bridge.ts` (server and op schema), `browser/scripts/bridge/pairing.ts` (bridge side of the handshake), `browser/extension/pairing.js` (shared crypto and the extension side), and `browser/extension/background.js` (op handlers).

## Transports

The bridge is one `Bun.serve` listener on `127.0.0.1`, port `9223` unless `BROWSE_BRIDGE_PORT` says otherwise. It serves three kinds of request.

| Request                     | Caller        | Checks                                                              | Purpose                           |
| --------------------------- | ------------- | ------------------------------------------------------------------- | --------------------------------- |
| `GET /ping`                 | anyone local  | `Host` header must be `127.0.0.1:<port>`                            | liveness                          |
| WebSocket upgrade on `/ext` | the extension | `Origin` must equal the fixed extension origin (`EXTENSION_ORIGIN`) | the extension's single connection |
| `POST` to any other path    | the CLI       | no `Origin` header, `Authorization: Bearer <token>`, a valid body   | an op (the CLI posts to `/rpc`)   |

Every request is refused with `403 bad host` when the `Host` header is not the bridge's own address. A browser page cannot call an op: `/ext` refuses any `Origin` except the extension's, and an op request refuses any `Origin` at all, both with `403`.

The token is a random UUID written to `bridge.token` (mode `0600`) in the state folder each time the bridge starts. The CLI reads it from the file; see [Data and state](data-and-state.md) for the folder.

## Calling an op

```http
POST /rpc HTTP/1.1
Host: 127.0.0.1:9223
Authorization: Bearer <token>

{"op": "cdp", "tab": "123", "method": "Page.navigate", "params": {"url": "https://example.com"}}
```

| Status | Meaning                                                                                            |
| ------ | -------------------------------------------------------------------------------------------------- |
| `200`  | Always carries JSON: `{"result": …}` on success, `{"error": "<message>"}` when the op failed       |
| `400`  | Body is not JSON, names an unknown op, or carries a field the op does not take or with a bad value |
| `401`  | Missing or wrong bearer token                                                                      |
| `403`  | Wrong `Host`, or the request carries an `Origin`                                                   |

An op that reaches the extension fails with `200` and an `error` when the extension refuses it, so an agent reads policy refusals as ordinary errors. The CLI throws on `error`. When the error starts with `refused: unknown op` or `refused: <op> does not take`, the loaded extension is older than the CLI, and the CLI appends a hint to reload it.

### Request validation

`parseRequest` accepts a body only when `op` is one of the ops below, and every other key is a field that op lists **and** passes that field's check. One bad or extra field rejects the whole request. There is no partial acceptance and no pass-through of unknown keys.

| Field                                                                      | Check                                           |
| -------------------------------------------------------------------------- | ----------------------------------------------- |
| `tab`                                                                      | string of 1 to 10 digits (a Chrome tab id)      |
| `method`                                                                   | string shaped `Domain.method` (`Page.navigate`) |
| `params`                                                                   | a JSON object, not an array                     |
| `kinds`                                                                    | array whose members are `"console"` or `"net"`  |
| `match`                                                                    | non-empty string, at most 500 characters        |
| `frame`                                                                    | 1 to 64 characters from `A-Z a-z 0-9 . _ -`     |
| `expression`                                                               | non-empty string, at most 100,000 characters    |
| `message`, `pattern`, `agent`, `untilGone`, `untilUrl`, `action`, `target` | any string                                      |

### Ops

The bridge answers `status`, `pair`, `unpair` and `events` itself. Every other op is forwarded to the extension.

| Op              | Fields                                             | Answered by | Result                                                                                      |
| --------------- | -------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------- |
| `status`        | none                                               | bridge      | `{ ext: boolean, keyId: string \| null, version: number }`                                  |
| `pair`          | none                                               | bridge      | `{ code }`, a 12-character pairing code shown in groups of four                             |
| `unpair`        | none                                               | bridge      | `"unpaired"`; deletes the pairing key and drops the extension's connection                  |
| `events`        | `tab`, `kinds`, `pattern`                          | bridge      | the buffered console and network lines for the tab, as one string                           |
| `rules`         | none                                               | extension   | the current agent rules, after Chrome policy is applied                                     |
| `tabs`          | none                                               | extension   | the tabs in the Agent group                                                                 |
| `open`          | none                                               | extension   | opens a new tab in the Agent group; refused when new tabs are blocked                       |
| `close`         | `tab`                                              | extension   | `"closed"`                                                                                  |
| `cdp`           | `tab`, `method`, `params`                          | extension   | the DevTools command's result, after the extension's `guard` allows `method`                |
| `handoff`       | `tab`, `message`, `agent`, `untilGone`, `untilUrl` | extension   | `"waiting"`; hands the tab to the user and shows the card                                   |
| `handoffStatus` | `tab`                                              | extension   | the handoff's state, checked against `untilGone` and `untilUrl` when set                    |
| `handoffEnd`    | `tab`                                              | extension   | `"ended"`                                                                                   |
| `intent`        | `tab`, `action`, `target`                          | extension   | the element's label for `target`, or `""`; logs one activity line                           |
| `body`          | `tab`, `match`                                     | extension   | the latest response whose URL contains `match`; refused when response bodies are blocked    |
| `frames`        | `tab`                                              | extension   | the page's frame tree; refused when frames are blocked                                      |
| `frameEval`     | `tab`, `frame`, `expression`                       | extension   | `Runtime.evaluate` output from an isolated world in that frame; the script guard still runs |

`rules`, `tabs`, `open`, `handoffStatus` and `handoffEnd` run without a granted tab. Every other forwarded op requires the tab to be in the Agent group, and otherwise fails with `tab <id> is not in the Agent group; click the extension icon on it to grant access`. Those ops are also refused while a handoff gives the turn to the user.

The extension applies its own rules to every forwarded op before it runs: `paused`, `blockNewTabs`, `blockResponseBodies`, `blockFrames` in `checkOp`, then the site lists and `guard` for `cdp`. The bridge cannot relax any of them, and no op reads or writes the rules. See [Agent rules](browser.md#agent-rules).

## Extension connection

The extension holds one WebSocket to `/ext`. At most one is trusted at a time: a new trusted connection replaces the previous one, and a connection that closes fails every call still waiting on it with `extension disconnected`. With no trusted connection, forwarded ops fail with `extension not connected; load browser/extension in Chrome`.

Messages are JSON text frames.

| Direction          | Shape                                                                        | Meaning                               |
| ------------------ | ---------------------------------------------------------------------------- | ------------------------------------- |
| bridge → extension | `{ "id": <n>, "op": …, …fields }`                                            | a forwarded op; `id` counts up from 1 |
| extension → bridge | `{ "id": <n>, "result": … }`                                                 | the op succeeded                      |
| extension → bridge | `{ "id": <n>, "error": "<message>" }`                                        | the op failed or was refused          |
| extension → bridge | `{ "event": { "tab": "<id>", "method": "<DevTools method>", "params": … } }` | a DevTools event, with no `id`        |

The bridge waits `EXTENSION_REPLY_TIMEOUT_MS` (30 seconds) for each reply and then fails the call with `extension did not answer in 30s`. The CLI's own timeout is that plus a 5-second margin, so the bridge's error arrives first.

A message that is not JSON, or whose `id` matches no pending call, is dropped. Until the handshake finishes, every frame is read as a handshake message and none is read as an op reply.

### Events

The bridge turns DevTools events into lines and keeps them for `events`. It does not forward events to the CLI.

| DevTools event                                                  | Line                                               | Kind      |
| --------------------------------------------------------------- | -------------------------------------------------- | --------- |
| `Runtime.consoleAPICalled`                                      | `[<type>] <arguments>`                             | `console` |
| `Runtime.exceptionThrown`                                       | `[exception] <description>`                        | `console` |
| `Log.entryAdded`                                                | `[<level>] <text> <url>`                           | `console` |
| `Browse.blocked` (sent by the extension when it refuses a call) | `[blocked] <text>`                                 | `console` |
| `Network.responseReceived`                                      | `<method> <status> <url>`                          | `net`     |
| `Network.loadingFailed`                                         | `<method> FAILED(<error>) <url>`                   | `net`     |
| `Page.javascriptDialogOpening`                                  | `[dialog:<type>] <message> -> accepted\|dismissed` | `console` |

`events` returns at most `EVENT_LINES_PER_QUERY` (100) lines. The bridge keeps `EVENTS_KEPT` (2000) lines and tracks at most `REQUESTS_TRACKED_MAX` (1000) in-flight requests. `pattern` is a case-insensitive regular expression matched against each line. A dialog event also makes the bridge answer the dialog itself through `cdp` (`Page.handleJavaScriptDialog`): `alert` and `beforeunload` are accepted and every other type is dismissed.

## Handshake

The extension and the bridge authenticate each other on every connection, before the bridge treats the socket as the extension. Messages are `{ "hs": "<step>", … }` and each side accepts exactly the step it expects next; anything else closes the socket with code `1008` and a reason.

**Normal connection**, when both sides hold the pairing key:

```
bridge → extension   { hs: "hello", nonce: <bridge nonce> }
extension → bridge   { hs: "auth", nonce: <extension nonce>, proof: HMAC(key, "extension", bridgeNonce, extensionNonce) }
bridge → extension   { hs: "ok", proof: HMAC(key, "bridge", bridgeNonce, extensionNonce) }
```

Both sides compare proofs in constant time. The bridge marks the socket trusted only after the extension's proof checks out, and the extension trusts the bridge only after the bridge's proof checks out. Nonces are 32 random bytes from each side per connection, so a recorded exchange cannot be replayed. The role label stops one side's proof being reflected back as the other's.

**First pairing**, when the user has run `browse pair` and entered its code in the extension's options:

```
bridge → extension   { hs: "hello", nonce }
extension → bridge   { hs: "pair", pub: <ECDH P-256 public key, JWK> }
bridge → extension   { hs: "pairPub", pub: <bridge's ephemeral public key> }
extension → bridge   { hs: "auth", nonce, proof }   proof is keyed with HKDF(shared secret, code)
bridge → extension   { hs: "ok", proof }
```

The bridge accepts `pair` only while at least one unexpired code is waiting. The proof in `auth` is checked against each waiting code. A match saves the derived key to `browser.key` (mode `0600`), clears all codes and resets the failure count. A miss counts as a failure, and after `PAIRING_FAILURES_MAX` (5) the bridge discards every waiting code. A code lives `PAIRING_CODE_TTL_MS` (10 minutes). The key is `HKDF-SHA-256` over the ECDH shared secret, salted with the code, so a process that watches the exchange cannot compute it without the code.

`status` returns `keyId`, the first 12 hex characters of the SHA-256 of the key, so the CLI and the extension's options page can show that both sides hold the same key without exposing it.

Refusal reasons the bridge sends in the close frame include `the extension is not paired with this bridge`, `wrong pairing code`, `no pairing code is waiting; run \`browse pair\` first`, `the extension sent a malformed nonce`and`the extension sent an unusable public key`.

## Versioning

`PROTOCOL_VERSION` (currently `5`, in `browser/scripts/shared/config.ts`) is returned by `status`. `ensureBridge` in `browser/scripts/client/startup.ts` kills a live bridge whose version differs and starts a new one, so a bridge left over from older code never serves newer CLI calls. Raise it whenever an op or field is added, removed or changed on the bridge side. A change on the extension side is caught differently: the extension refuses an op or field it does not know, and the CLI tells the user to reload the extension.

When you add an op:

1. Add it to `OPS` in `bridge.ts` with its fields, and add a check to `FIELD_CHECKS` for any new field.
2. Handle it in `background.js`, in `TAB_FREE_OPS` if it needs no granted tab, otherwise in `GRANTED_OPS`. Add any rule that restricts it to `checkOp` in `policy.js`.
3. Raise `PROTOCOL_VERSION`.
4. Add the op to the table above, and cover it in `browser/scripts/test/attack.e2e.test.ts`.

## Ports and state

| Setting              | Default           | Where                                       |
| -------------------- | ----------------- | ------------------------------------------- |
| `BROWSE_BRIDGE_PORT` | `9223`            | the bridge and the CLI only                 |
| `BROWSE_STATE`       | `~/.cache/browse` | `bridge.token`, `browser.key`, `bridge.pid` |

The extension's port is the constant `BRIDGE_PORT = 9223` in `background.js` and ignores `BROWSE_BRIDGE_PORT`, so a bridge on another port needs `background.js` changed too, as [Develop](browser.md#develop) says. The bridge refuses to start as root or with an elevated Windows token.
