# MCP in Alphonse

Alphonse does not ship an MCP server, and it does not act as an MCP client. It contains no JSON-RPC handling, no `.mcp.json`, no MCP server configuration and no MCP SDK dependency. The only MCP traffic in a run is the one case below, where Alphonse starts a Kiro session and lets that session call a GitLab MCP server the user has configured in Kiro. The local [browser bridge](browser-protocol.md) is its own HTTP and WebSocket protocol and has nothing to do with MCP.

## Where MCP is used

| Place                                                      | MCP                                                                                                                                     |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Post comments (`src/board/engines/post.ts`, `postByAgent`) | **On.** Three GitLab tools are trusted: `@gitlab/get_merge_request`, `@gitlab/list_merge_requests`, `@gitlab/save_merge_request_review` |
| Board chat, PR opening (`kiro.ts`)                         | Chat trusts only `execute_bash,fs_read`                                                                                                 |
| Stage agents (`src/tick/files/agents.ts`)                  | None granted: the generated tool lists hold read, write, shell, grep, glob and (orchestrator only) subagent                             |

### Post comments

The Post comments button on a finished review job calls `postByAgent`. It runs

```
kiro-cli chat --v3 --no-interactive --trust-tools=execute_bash,fs_read,@gitlab/get_merge_request,@gitlab/list_merge_requests,@gitlab/save_merge_request_review "<prompt>"
```

with `ALPHONSE_ROOT` set. The prompt tells the agent to:

1. read `comments.md` and `job.json` in the job folder;
2. find the one open merge request whose source branch is `review.head_ref`, with `get_merge_request` and `list_merge_requests`, and post nothing if zero or several match;
3. read the MR's existing discussions and skip any comment already posted;
4. post the rest once, as one review, with `save_merge_request_review` and method `submit_review`: one inline comment per `file:line` block, no approval;
5. write `posted.md` with a link to each posted note, and never approve, merge, push, edit code or post twice.

Success is the existence of `posted.md`; the job audit log records `post-comments: posted`. Any other outcome, including Kiro not being enabled or not on `PATH`, appends the reason to `post-requested.md`, leaves the click as a `post` row in `job queue`, and a session finishes the job by hand. `SKILL.md` describes that fallback as posting "through the forge MCP tool".

Alphonse writes no MCP configuration for this. The trusted tool names use the `@gitlab/<tool>` form, which Kiro's docs describe as `@server/tool` entries for `--trust-tools` in a non-interactive V3 run on Kiro CLI 3.3.0 or later ([Headless mode](https://kiro.dev/docs/cli/headless/)). The run passes `--no-interactive`, so that list applies to it. Kiro documents `kiro-cli mcp add` for configuring a server ([CLI reference](https://kiro.dev/docs/reference/cli-commands/)). If `posted.md` is missing after the run, `postByAgent` takes the failure path above.

### Limits

- **GitLab only.** There is no GitHub equivalent. GitHub reviews fall back to a session posting by hand ([risks.md](risks.md), R11).

## Where MCP is turned off

The board chat runs Kiro with `--no-interactive --trust-tools=execute_bash,fs_read` (`src/board/engines/kiro.ts`). Kiro's docs say `--trust-tools` applies to non-interactive V3 runs and that interactive V3 ignores it ([CLI reference](https://kiro.dev/docs/reference/cli-commands/), [Headless mode](https://kiro.dev/docs/cli/headless/)). `--no-interactive` is passed so the list is enforced. The chat did not pass it before, and the docs do not say `--output-format stream-json` alone makes the flag apply.

## Guard behaviour

The stage-agent guard (`bin/guard`) checks shell and write tools only. On Kiro, MCP tools arrive as `mcp_<server>_<tool>`, which the guard treats as neither, so it allows them. The generated Kiro profiles leave MCP out of `tools`, but nothing in the guard enforces that. See [Gaps on Kiro](guard-hooks.md#gaps-on-kiro), item 2.

## Related

- [Bot](bot.md) describes what the chat's tool list enforces.
- [Components](components.md) describes the engines.
- [Browser bridge protocol](browser-protocol.md) is Alphonse's own, non-MCP local API.
