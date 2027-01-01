# Models and effort

Alphonse chooses a model in four places: the stage agents, the pass that the tick loop starts, the board chat and the VS Code launcher. Effort is set only by the board chat and the launcher. This page lists what each place sends to Claude Code, OpenCode and Kiro, and where the choice comes from in the code.

## Stage agents

Each stage node in `nodes/*.json` and `nodes/catalog/*.json` names a model tier in `model`: `large`, `mid` or `small`. `bin/job pipeline check` rejects any other value (`MODELS` in `src/job/pipeline/pipeline.ts`). `bin/tick setup` turns the tier into a model ID when it writes the stage agent files (`CLAUDE_TIER` and `KIRO_TIER` in `src/tick/files/agents.ts`).

| Tier    | Stages                                                                                 | Claude Code (`.claude/agents/alphonse-<stage>.md`) | Kiro (`.kiro/agents/alphonse-<stage>.json`) | OpenCode (`opencode.jsonc`) |
| ------- | -------------------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------- | --------------------------- |
| `large` | `spec`                                                                                 | `opus`                                             | `claude-opus-5.5`                           | not set                     |
| `mid`   | `architecture-review`                                                                  | `sonnet`                                           | `claude-sonnet-5.5`                         | not set                     |
| `small` | every other stage, and the `alphonse-explore` agent that stages use for broad searches | `haiku`                                            | `claude-haiku-4.5`                          | not set                     |

- OpenCode stage agents carry no `model`, so they run on OpenCode's configured default model.
- No harness gets a per-stage effort. Claude Code and Kiro have no effort field in an agent file, so a stage agent runs at the effort of the session that started it.
- To move a stage to another tier, change `model` in its node and run `bin/tick setup` to rewrite the agent files.

## Tick loop passes

The tick loop starts each pass as the stage's own agent, so the pass runs on the tier model from the table above and has the stage's skill in its system prompt (`runStagePass` in `src/tick/run/stage-pass.ts`). No command passes `--effort`, so effort is the harness's default.

| Harness     | Pass command                                                                | Model the pass runs on                                                                                                            |
| ----------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code | `claude -p ... --agent alphonse-<stage> <prompt>`                           | The stage's tier                                                                                                                  |
| OpenCode    | `opencode run --standalone --format json --agent alphonse-<stage> <prompt>` | OpenCode's default: its models are `provider/model` IDs, so there is no tier to map                                               |
| Kiro        | `kiro-cli chat --v3 ... --agent alphonse-<stage> <prompt>`                  | The stage's tier. When `kiro-cli chat --list-models` lists models and the tier's is not one of them, the pass adds `--model auto` |

The startup probe runs as the CLI's default agent (`alphonse` on Kiro) on the `small` tier's model, with the same `auto` fallback on Kiro (`runAsTier` in `src/tick/run/stage-pass.ts`). It tests the permission rules, the guard and the sandbox, which are the same for every model. OpenCode names no model for a tier, so its probe keeps OpenCode's default model.

The small stages use the same `haiku` alias. If your Claude plan or provider does not offer that model, Claude Code may switch to another model and say so, or the probe stops the loop, with Claude Code's own error in the output. On Bedrock or Google Cloud, set `ANTHROPIC_DEFAULT_HAIKU_MODEL` to a model you have.

These run as the CLI's default agent on its default model:

- A stage that no board lists, because it has no generated agent. Its prompt carries the stage rules.
- Every pass when `stage_command` is set in `.planning/alphonse/config.json`. The prompt carries the stage rules. Add `--agent`, `--model` or `--effort` to that command yourself if you want them.

To see what each stage of a job cost, run `bin/job cost <id>`. It also names the model each stage ran on, except on OpenCode and Kiro, whose runs do not record one.

## Board chat

The chat panel on the board has a model menu and an effort menu (`dashboard/ask/options.ts`). The server checks the request and builds the command line in `src/board/engines/`.

| Step         | What happens                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Engine       | Must be listed in `engines` in `.planning/alphonse/config.json`. With no `engines`, only the configured `harness` is allowed (`enabledEngines` in `registry.ts`).                                                                                                                                                                                                                                                |
| Model list   | Claude Code: a fixed list in `models.ts` (`opus`, `sonnet`, `haiku` and full IDs). Kiro: read once from `kiro-cli chat --list-models --format json` and cached until the server restarts. OpenCode: no list.                                                                                                                                                                                                     |
| Model check  | A model name must match `MODEL_NAME` in `registry.ts`, or the request fails with `bad model name`.                                                                                                                                                                                                                                                                                                               |
| Effort check | Effort must be one of `low`, `medium`, `high`, `xhigh`, `max`. Any other value is dropped, not rejected.                                                                                                                                                                                                                                                                                                         |
| Defaults     | Board chat always sends `act: true` (`CHAT_BAR_ONLY_ACTS` in `routes-post.ts`), so with no pick the server uses the cheapest setting (`CHEAPEST` in `ask.ts`): Claude Code `haiku` at `low`, Kiro `claude-haiku-5.5` at `low`. OpenCode gets no model or effort flag, so its own default applies; its menus still show `Default (big pickle)` and `Default (low)` as placeholders (`options.ts` `ACT_DEFAULTS`). |
| Compaction   | When a chat passes the compaction limit, the summary turn always runs on the cheapest setting above (no flags for OpenCode). The summary call uses `act: false`; no other caller does.                                                                                                                                                                                                                           |

How the pick reaches each CLI:

| Harness     | Model             | Effort                                                                                  |
| ----------- | ----------------- | --------------------------------------------------------------------------------------- |
| Claude Code | `--model <model>` | `--effort <effort>`                                                                     |
| Kiro        | `--model <model>` | `--effort <effort>`                                                                     |
| OpenCode    | `--model <model>` | appended to the model as `<model>#<effort>`, only when a model is picked and has no `#` |

## VS Code launcher

The extension starts Claude Code with `--model opus --fallback-model sonnet --effort high` and Kiro with `--model claude-opus-5.5 --effort high` (`CLAUDE_MODEL`, `CLAUDE_FALLBACK_MODEL`, `KIRO_MODEL` and `EFFORT` in `vscode/extension.js`), for that terminal only. Nothing is written to the CLI's settings. OpenCode is started without either flag, because it needs a `provider/model` ID and has no effort flag. `opus` is Claude Code's alias for the latest Opus model, so it needs no update when a new one ships, and Claude Code switches to `sonnet` when Opus is unavailable. Changing a pinned value needs an extension release (see [Component deep dives](components.md)).

## Known gaps

- **Kiro model IDs are hard-coded and may not exist on the account.** `KIRO_TIER` pins `claude-opus-5.5`, `claude-sonnet-5.5` and `claude-haiku-4.5`, the board chat defaults Kiro to `claude-haiku-5.5`, and the VS Code launcher pins `claude-opus-5.5`. Which models a Kiro account offers varies by plan and region. On 2026-12-18, `kiro-cli chat --list-models` on the maintainer's machine listed `auto`, `claude-sonnet-4.5` and `claude-haiku-4.5` among others, and none of the `5.5` IDs. A pinned model that isn't offered can fail the first prompt instead of falling back. The tick loop checks that list and falls back to `auto`; the board chat and the VS Code launcher do not.
- **The small tier differs between stages and chat on Kiro.** Stage agents use `claude-haiku-4.5` and the board chat uses `claude-haiku-5.5`.
- **OpenCode ignores tiers.** Every OpenCode stage runs on the same default model, so `spec` gets no stronger model there.
