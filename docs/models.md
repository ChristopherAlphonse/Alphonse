# Models and effort

Alphonse chooses a model in four places: the stage agents, the pass that the tick loop starts, the board chat and the VS Code launcher. Effort is set only by the board chat and the launcher. This page lists what each place sends to Kiro, and where the choice comes from in the code.

## Stage agents

Each stage node in `nodes/*.json` and `nodes/catalog/*.json` names a model tier in `model`: `large`, `mid` or `small`. `bin/job pipeline check` rejects any other value (`MODELS` in `src/job/pipeline/pipeline.ts`). `bin/tick setup` turns the tier into a model ID when it writes the stage agent files (`KIRO_TIER` in `src/tick/files/agents.ts`).

| Tier    | Stages                                                                                 | Kiro (`.kiro/agents/alphonse-<stage>.json`) |
| ------- | -------------------------------------------------------------------------------------- | ------------------------------------------- |
| `large` | `spec`                                                                                 | `claude-opus-5.5`                           |
| `mid`   | `architecture-review`                                                                  | `claude-sonnet-5.5`                         |
| `small` | every other stage, and the `alphonse-explore` agent that stages use for broad searches | `claude-haiku-4.5`                          |

- No stage gets a per-stage effort. Kiro has no effort field in an agent file, so a stage agent runs at the effort of the session that started it.
- To move a stage to another tier, change `model` in its node and run `bin/tick setup` to rewrite the agent files.

## Tick loop passes

The tick loop starts each pass with `kiro-cli chat --v3 ... --agent alphonse <prompt>`, from `stageArgv` in `src/tick/run/argv.ts`. The command passes no `--model` or `--effort`, so the pass runs on Kiro's default (`auto`; `.kiro/agents/alphonse.json` sets no `model`), and the stage agent it starts then uses its tier model from the table above.

A `stage_command` in `.planning/alphonse/config.json` replaces the pass command, and that is where you would add `--model` or `--effort` for every pass.

## Board chat

The chat panel on the board has a model menu and an effort menu (`dashboard/ask/options.ts`). The server checks the request and builds the command line in `src/board/engines/`.

| Step         | What happens                                                                                                                                                                                |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Engine       | Must be listed in `engines` in `.planning/alphonse/config.json`. With no `engines`, only the configured `harness` is allowed (`enabledEngines` in `registry.ts`).                           |
| Model list   | Read once from `kiro-cli chat --list-models --format json` and cached until the server restarts.                                                                                            |
| Model check  | A model name must match `MODEL_NAME` in `registry.ts`, or the request fails with `bad model name`.                                                                                          |
| Effort check | Effort must be one of `low`, `medium`, `high`, `xhigh`, `max`. Any other value is dropped, not rejected.                                                                                    |
| Defaults     | Board chat always sends `act: true` (`CHAT_BAR_ONLY_ACTS` in `routes-post.ts`), so with no pick the server uses the cheapest setting (`CHEAPEST` in `ask.ts`): `claude-haiku-5.5` at `low`. |
| Compaction   | When a chat passes the compaction limit, the summary turn always runs on the cheapest setting above. The summary call uses `act: false`; no other caller does.                              |

The pick reaches `kiro-cli` as `--model <model>` and `--effort <effort>`.

## VS Code launcher

The extension starts Kiro with `--model claude-opus-5.5 --effort high` (`MODEL` and `EFFORT` in `vscode/extension.js`), for that terminal only. Nothing is written to Kiro's settings. Changing the model needs an extension release (see [Component deep dives](components.md)).

## Known gaps

- **Kiro model IDs are hard-coded and may not exist on the account.** `KIRO_TIER` pins `claude-opus-5.5`, `claude-sonnet-5.5` and `claude-haiku-4.5`, the board chat defaults Kiro to `claude-haiku-5.5`, and the VS Code launcher pins `claude-opus-5.5`. Which models a Kiro account offers varies by plan and region. On 2026-12-18, `kiro-cli chat --list-models` on the maintainer's machine listed `auto`, `claude-sonnet-4.5` and `claude-haiku-4.5` among others, and none of the `5.5` IDs. A pinned model that isn't offered can fail the first prompt instead of falling back. Check with `kiro-cli chat --list-models` before relying on the `large` and `mid` tiers on Kiro.
- **The small tier differs between stages and chat on Kiro.** Stage agents use `claude-haiku-4.5` and the board chat uses `claude-haiku-5.5`.
