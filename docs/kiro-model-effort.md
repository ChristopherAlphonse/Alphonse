# Pick a model and effort level in Kiro CLI

Checked on 2026-11-09 against Kiro CLI 3.1.0 (agent engine v3). Model IDs and effort levels change often. Re-check with `kiro-cli chat --list-models` and `/model` before relying on the lists here.

## Short answer

| Where        | Model                                    | Effort                                                                       |
| ------------ | ---------------------------------------- | ---------------------------------------------------------------------------- |
| Main session | `/model`, `--model`, `chat.defaultModel` | `/effort`, `--effort`, `chat.modelDefaults`                                  |
| Sub-agent    | `model` field in the custom agent file   | Not supported per sub-agent. Use a workflow step (`modelId`, `effortLevel`). |

Asking in a prompt ("use Opus for the sub-agent") does not change a normal sub-agent's model. The sub-agent tool (`invoke_sub_agent`) takes an agent name and a prompt, with no model or effort argument. The agent file decides the model.

## Main session

| What                 | How                                                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------------------- |
| Model, this session  | `/model`, or `/model claude-opus-5.5`                                                                   |
| Model, one launch    | `kiro-cli chat --model claude-opus-5.5`                                                                 |
| Model, saved         | `kiro-cli settings chat.defaultModel claude-opus-5.5` (add `--workspace` to save for this repo only)    |
| Effort, this session | `/effort high` (bare `/effort` opens the `/model` picker on Effort)                                     |
| Effort, one launch   | `kiro-cli chat --effort high`                                                                           |
| Effort, saved        | `/effort set-current-as-default` for the current model, or set Effort inside `/model` (saved per model) |

In V3, `--model` and `--effort` apply only to the session they start and are not saved.

Levels are `low`, `medium`, `high`, `xhigh` and `max`. GPT-5.6 models also take `none`. Each model accepts a subset and the picker shows only those. For Sonnet 5.5 the docs disagree: the table lists up to `max`, the text says `low` to `high`. Trust the picker.

### Save effort per model

Put `chat.modelDefaults` in `~/.kiro/settings/cli.json` (all repos) or `.kiro/settings/cli.json` (one repo). Claude models use `output_config.effort`. GPT-5.6 models use `reasoning.effort`.

```json
{
  "chat.modelDefaults": {
    "claude-sonnet-5.5": { "output_config": { "effort": "high" } },
    "gpt-5.6-sol": { "reasoning": { "effort": "max" } }
  }
}
```

- Effort precedence, highest first: the session value (`/effort`, Effort in `/model`, `--effort`), repo `chat.modelDefaults`, user `chat.modelDefaults`, the model's own default.
- Thinking is a separate setting: `/model` then Thinking, or `chat.modelDefaults.<model>.thinking.type`. "Show thinking" in `/settings display` only shows or hides the text.
- `kiro-cli settings list` shows saved values. `kiro-cli settings open` opens the file.

## Sub-agent model

Pin `model` in a custom agent file, then name that agent in the prompt.

Save as `.kiro/agents/reviewer.json` (this repo) or `~/.kiro/agents/reviewer.json` (all repos):

```json
{
  "name": "reviewer",
  "description": "Reviews diffs for bugs and security issues.",
  "prompt": "You review code. Report findings with file and line. Do not edit files.",
  "model": "claude-opus-5.5",
  "tools": ["read"]
}
```

In V3 a Markdown file also works: the front matter holds the fields (`model: claude-opus-5.5`) and the body is the prompt.

Then ask:

```text
Use the reviewer agent to review the changes in src/
```

- Add "in parallel" to run several sub-agents at once. With no agent named, Kiro picks one by `description`.
- `kiro-cli agent list` shows the agents it found. Run it inside the repo to see repo agents.
- An agent that delegates needs `subagent` in its `tools`. Kiro asks before starting a sub-agent unless a `subagent` allow rule exists. See https://kiro.dev/docs/custom-agents/subagents.md.
- If the pinned model is unavailable, the first prompt can fail instead of falling back. Pick another with `/model` or edit the agent's `model`.
- `kiro-cli agent validate --path <file>` reads JSON only (it errors on a Markdown agent file) and printed no error for a file with an unknown `effort` key. A clean pass proves little.

## Sub-agent effort

There is no per-sub-agent effort setting. The agent config reference lists no effort field, and the sub-agent tool has no effort argument. The documented way is a workflow step, which takes both a model and an effort.

1. Run `kiro-cli settings chat.enableWorkflows true`, then restart Kiro CLI.
2. Ask in plain words: "Run this as a workflow: one step with the reviewer agent on claude-opus-5.5 at high effort." Kiro can draft the recipe. Or write `.kiro/workflows/review.workflow.json` yourself:

```json
{
  "name": "review",
  "inputs": { "target": "string" },
  "steps": [
    {
      "type": "step",
      "id": "review",
      "agent": "reviewer",
      "prompt": "Review {{target}} for bugs and security issues.",
      "modelId": "claude-opus-5.5",
      "effortLevel": "high"
    }
  ]
}
```

3. Ask Kiro to run `validate_workflow` on the file, then run it with `/workflow run review --target src/`.

Notes:

- `modelId` and `effortLevel` can also sit at the top of the recipe as defaults for every step. A step's own value overrides the recipe's and the parent session's.
- `modelId: "auto"` or leaving it out means "inherit the parent session's model".
- The `agent` must be workflow-capable: one in `.kiro/agents/` or a bundled `wf-*` agent. Built-in sub-agents do not qualify.
- A step runs in its own session. It is not an `invoke_sub_agent` call.
- Workflows use more tokens than one chat.
- Recipe reference: https://kiro.dev/docs/workflows/authoring.md

## Not documented or not tested

- That a sub-agent really runs on its agent file's pinned `model`. The docs define the field as "the model ID to use for this agent" and say any custom agent can run as a sub-agent. Nothing states the pin for sub-agent runs, and it was not tested.
- Whether a sub-agent uses the session's effort or the `chat.modelDefaults` entry for its pinned model.
- Whether Kiro reads an `effort` key in an agent file. No doc lists one, so do not rely on it.
- The workflow recipe above was not run.

## Model IDs seen on 2026-11-09

From `kiro-cli chat --list-models`: `claude-opus-5.5`, `claude-sonnet-5.5` (default), `claude-opus-5`, `claude-sonnet-5`, `claude-opus-4.8`, `claude-opus-4.7`, `claude-opus-4.6`, `claude-sonnet-4.6`, `claude-opus-4.5`, `claude-haiku-4.5`. Availability varies by account and region.

## Sources

- https://kiro.dev/docs/models/effort.md
- https://kiro.dev/docs/models.md
- https://kiro.dev/docs/custom-agents/configuration-reference.md
- https://kiro.dev/docs/custom-agents/subagents.md
- https://kiro.dev/docs/workflows.md
- https://kiro.dev/docs/workflows/authoring.md
- Local checks on Kiro CLI 3.1.0: `kiro-cli chat --help`, `kiro-cli settings --help`, `kiro-cli chat --list-models`, `kiro-cli agent validate`.
