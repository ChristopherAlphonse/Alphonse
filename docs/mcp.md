# MCP in Alphonse

Alphonse does not ship an MCP server, and it does not act as an MCP client. It contains no JSON-RPC handling, no `.mcp.json`, no MCP server configuration and no MCP SDK dependency. The only MCP traffic in a run is the one case below, where Alphonse starts a Kiro session and lets that session call a GitLab MCP server the user has configured in Kiro. The local [browser bridge](browser-protocol.md) is its own HTTP and WebSocket protocol and has nothing to do with MCP.

## Where MCP is used

| Place                                                          | CLI       | MCP                                                                                                                                     |
| -------------------------------------------------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Post comments (`src/board/engines/post.ts`, `postByAgent`)     | Kiro      | **On.** Three GitLab tools are trusted: `@gitlab/get_merge_request`, `@gitlab/list_merge_requests`, `@gitlab/save_merge_request_review` |
| Board chat, PR opening (`kiro.ts`, `claude.ts`, `opencode.ts`) | all three | Chat on Kiro trusts only `execute_bash,fs_read`; Claude runs with an empty MCP config; OpenCode passes no MCP option                    |
| Stage agents (`src/tick/files/agents.ts`)                      | all three | None granted: the generated tool lists hold read, write, shell, grep, glob and (orchestrator only) subagent                             |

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
- **Kiro only.** Claude and OpenCode never post comments. The project rule to support every CLI covers how Alphonse drives an agent, so this one-CLI path is an exception. Closing it means a Claude and an OpenCode equivalent, or a comparison table of what each CLI can do.

## Where MCP is turned off

| CLI      | How                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Source                                                                              |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Claude   | `--strict-mcp-config --mcp-config '{"mcpServers":{}}'`. Claude's docs say the flag skips MCP servers from places such as `.mcp.json`, `~/.claude.json` or a plugin and loads only those passed with `--mcp-config` ([CLI reference](https://code.claude.com/docs/en/cli-reference))                                                                                                                                                                                                                                                                                                                                                                                                                     | `src/board/engines/claude.ts`; asserted in `src/board/engines/test/drivers.test.ts` |
| Kiro     | `--trust-tools=execute_bash,fs_read` with `--output-format stream-json` and no `--no-interactive`. Kiro's docs say `--trust-tools` applies to non-interactive V3 runs and that interactive V3 ignores it ([CLI reference](https://kiro.dev/docs/reference/cli-commands/), [Headless mode](https://kiro.dev/docs/cli/headless/)). Whether this run counts as non-interactive is not established: the docs define `--no-interactive` as the headless flag, and say `--sandbox` is for a V3 headless run "with `--no-interactive` or `--output-format stream-json`", but never say stream-json alone makes `--trust-tools` apply. A comment in `src/tick/run/argv.ts` asserts that it does, with no source | `src/board/engines/kiro.ts`                                                         |
| OpenCode | Nothing. The driver passes `run --auto` and no MCP option. OpenCode's docs say configured MCP servers connect automatically unless marked `disabled` ([MCP servers](https://opencode.ai/docs/mcp-servers/))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `src/board/engines/opencode.ts`                                                     |

OpenCode is the gap: nothing in the driver or its tests limits MCP there. OpenCode's [CLI page](https://opencode.ai/docs/cli/) does not document the `--auto` flag the driver passes, so what it does is not established here.

## Guard behaviour

The stage-agent guard (`bin/guard`) checks shell and write tools only. On Kiro, MCP tools arrive as `mcp_<server>_<tool>`, which the guard treats as neither, so it allows them. The generated Kiro profiles leave MCP out of `tools`, but nothing in the guard enforces that. See [Gaps on Kiro](guard-hooks.md#gaps-on-kiro), item 2.

## Related

- [Bot](bot.md) lists the Claude MCP flag in its enforcement table.
- [Components](components.md) describes the engines.
- [Browser bridge protocol](browser-protocol.md) is Alphonse's own, non-MCP local API.
