import { afterAll, expect, test } from "bun:test";
import { answer, inRoot, makeRoot, removeRoot, src } from "../../tick/test/fixture.ts";

type Event = { agent: string; kind: string; title: string; body: string; ref?: string };
type Tokens = { input: number; cacheRead: number; cacheWrite: number; output: number };
type Run = {
  model: string;
  tokens: Tokens | null;
  credits: number | null;
  cost: number | null;
  subCost: number | null;
  agents: Record<string, { label: string; status: string }>;
  requests: number | null;
  firstContext: number | null;
  peakContext: number | null;
  compactions: number | null;
  subCompactions: number | null;
  toolMix: Record<string, number>[];
  events: Event[];
  final: string;
};
type Harness = "claude" | "opencode" | "kiro";
type Supported = { stream: object[] };
type Unsupported = { unsupported: string; stream: object[] };
type Behaviour = {
  name: string;
  clis: Record<Harness, Supported | Unsupported>;
  holds: (run: Run) => void;
  absent?: (run: Run) => void;
};

const HARNESSES: Harness[] = ["claude", "opencode", "kiro"];
const REF = "call_1";
const SUBAGENT_LABEL = "Check the tests";
const KIRO_CREDITS = 0.25;
const CREDIT_PRECISION = 5;
const RUN_COST = 0.5;
const TOOL_PAIR = 2;

const claudeAssistant = (id: string, content: object[], parent: string | null = null) => ({
  type: "assistant",
  parent_tool_use_id: parent,
  message: {
    id,
    usage: {
      input_tokens: 4,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
      output_tokens: 2,
    },
    content,
  },
});
type Request = { input: number; read: number; write: number };
const FIRST_REQUEST: Request = { input: 2, read: 100, write: 30 };
const PEAK_REQUEST: Request = { input: 5, read: 400, write: 20 };
const LAST_REQUEST: Request = { input: 1, read: 200, write: 10 };
const SUBAGENT_REQUEST: Request = { input: 9000, read: 0, write: 0 };
const NO_USAGE: Request = { input: 0, read: 0, write: 0 };
const REQUESTS = 3;
const FIRST_CONTEXT = 132;
const PEAK_CONTEXT = 425;
const SUBAGENT_COST = 0.2;

const claudeRequest = (
  id: string,
  { input, read, write }: Request,
  parent: string | null = null,
) => ({
  type: "assistant",
  parent_tool_use_id: parent,
  message: {
    id,
    usage: {
      input_tokens: input,
      cache_read_input_tokens: read,
      cache_creation_input_tokens: write,
      output_tokens: 1,
    },
    content: [],
  },
});
const opencodeRequest = (sessionID: string, { input, read, write }: Request) => ({
  type: "step_finish",
  sessionID,
  part: { tokens: { input, output: 1, reasoning: 0, cache: { read, write } } },
});
const claudeToolUse = (id: string, name: string, input: object = {}) =>
  claudeAssistant(`msg_${id}`, [{ type: "tool_use", id, name, input }]);
const claudeToolResult = (id: string, outcome: "ok" | "failed") => ({
  type: "user",
  message: {
    content: [
      { type: "tool_result", tool_use_id: id, is_error: outcome === "failed", content: "out" },
    ],
  },
});
const opencodeTool = (status: "completed" | "error", sessionID = "ses_main") => ({
  type: "tool_use",
  sessionID,
  part: {
    callID: REF,
    tool: "read",
    state: { status, input: { filePath: "a.ts" }, output: "out", error: "out" },
  },
});
const opencodeStep = (sessionID: string) => ({
  type: "step_finish",
  sessionID,
  part: { tokens: { input: 4, output: 2, reasoning: 0, cache: { read: 0, write: 0 } } },
});
const kiro = (update: object) => ({ type: "sessionUpdate", data: { update } });
const kiroToolCall = (id: string, title: string) =>
  kiro({ sessionUpdate: "tool_call", toolCallId: id, title, rawInput: {} });
const kiroToolDone = (status: "completed" | "failed") =>
  kiro({ sessionUpdate: "tool_call_update", toolCallId: REF, status, content: [] });

const toolEvents = (run: Run): Event[] =>
  run.events.filter((event) => ["tool", "result", "error"].includes(event.kind));

const BEHAVIOURS: Behaviour[] = [
  {
    name: "a tool call and its result share one ref",
    clis: {
      claude: { stream: [claudeToolUse(REF, "Read"), claudeToolResult(REF, "ok")] },
      opencode: { stream: [opencodeTool("completed")] },
      kiro: { stream: [kiroToolCall(REF, "read"), kiroToolDone("completed")] },
    },
    holds: (run) => {
      const [call, result] = toolEvents(run);
      expect(toolEvents(run)).toHaveLength(TOOL_PAIR);
      expect([call?.kind, result?.kind, call?.ref, result?.ref]).toEqual([
        "tool",
        "result",
        REF,
        REF,
      ]);
      expect(call?.title).not.toBe("");
    },
  },
  {
    name: "a failed tool call shows as an error",
    clis: {
      claude: { stream: [claudeToolUse(REF, "Read"), claudeToolResult(REF, "failed")] },
      opencode: { stream: [opencodeTool("error")] },
      kiro: { stream: [kiroToolCall(REF, "read"), kiroToolDone("failed")] },
    },
    holds: (run) => expect(toolEvents(run).map((event) => event.kind)).toEqual(["tool", "error"]),
  },
  {
    name: "the run's final answer is the final text",
    clis: {
      claude: {
        stream: [
          claudeAssistant("m1", [{ type: "text", text: "working" }]),
          { type: "result", result: "the answer" },
        ],
      },
      opencode: {
        stream: [
          { type: "text", sessionID: "ses_main", part: { text: "working" } },
          { type: "text", sessionID: "ses_main", part: { text: "the answer" } },
        ],
      },
      kiro: {
        stream: [
          kiro({
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "working" },
          }),
          { type: "runFinished", data: { finalText: "the answer" } },
        ],
      },
    },
    holds: (run) => expect(run.final).toBe("the answer"),
  },
  {
    name: "a run that fails says why in an error event",
    clis: {
      claude: { stream: [{ type: "result", is_error: true, subtype: "error", result: "limit" }] },
      opencode: { stream: [{ type: "error", sessionID: "ses_main", error: "limit" }] },
      kiro: { stream: [{ type: "runError", data: { stage: "prompt", message: "limit" } }] },
    },
    holds: (run) => {
      const errors = run.events.filter((event) => event.kind === "error");
      expect(errors).toHaveLength(1);
      expect(errors[0]?.body).toContain("limit");
    },
  },
  {
    name: "token usage is counted",
    clis: {
      claude: { stream: [claudeAssistant("m1", [{ type: "text", text: "hi" }])] },
      opencode: { stream: [opencodeStep("ses_main")] },
      kiro: {
        unsupported: "kiro-cli's stream reports credits through meteringUsage, never tokens",
        stream: [{ type: "metadata", data: { meteringUsage: [{ value: 0.1, unit: "credit" }] } }],
      },
    },
    holds: (run) =>
      expect(run.tokens).toEqual({ input: 4, cacheRead: 0, cacheWrite: 0, output: 2 }),
    absent: (run) => expect(run.tokens).toBeNull(),
  },
  {
    name: "credits are counted",
    clis: {
      claude: {
        unsupported: "claude's stream reports tokens and total_cost_usd, not credits",
        stream: [claudeAssistant("m1", [{ type: "text", text: "hi" }])],
      },
      opencode: {
        unsupported: "opencode reports tokens per step, not credits",
        stream: [opencodeStep("ses_main")],
      },
      kiro: {
        stream: [
          { type: "metadata", data: { meteringUsage: [{ value: 0.1, unit: "credit" }] } },
          { type: "metadata", data: { meteringUsage: [{ value: 0.15, unit: "credit" }] } },
        ],
      },
    },
    holds: (run) => expect(run.credits).toBeCloseTo(KIRO_CREDITS, CREDIT_PRECISION),
    absent: (run) => expect(run.credits).toBeNull(),
  },
  {
    name: "the cost in dollars is the CLI's own figure",
    clis: {
      claude: {
        stream: [
          { type: "result", result: "started a subagent", total_cost_usd: 0.2 },
          { type: "result", result: "done", total_cost_usd: RUN_COST },
        ],
      },
      opencode: {
        stream: [0.2, 0.3].map((cost) => ({
          type: "step_finish",
          sessionID: "ses_main",
          part: { cost, tokens: {} },
        })),
      },
      kiro: {
        unsupported: "kiro reports credits, not dollars",
        stream: [{ type: "metadata", data: { meteringUsage: [{ value: 0.1, unit: "credit" }] } }],
      },
    },
    holds: (run) => expect(run.cost).toBeCloseTo(RUN_COST, CREDIT_PRECISION),
    absent: (run) => expect(run.cost).toBeNull(),
  },
  {
    name: "the model is named",
    clis: {
      claude: { stream: [{ type: "system", subtype: "init", model: "claude-sonnet-5-5" }] },
      opencode: {
        unsupported: "runs.ts reads no model from opencode's events",
        stream: [opencodeStep("ses_main")],
      },
      kiro: {
        unsupported: "runs.ts reads no model from kiro's ACP updates",
        stream: [kiroToolCall(REF, "read")],
      },
    },
    holds: (run) => expect(run.model).toBe("claude-sonnet-5-5"),
    absent: (run) => expect(run.model).toBe(""),
  },
  {
    name: "a subagent is listed with its label, and its tools stay out of the tool mix",
    clis: {
      claude: {
        stream: [
          claudeToolUse("tu_agent", "Agent", { description: SUBAGENT_LABEL }),
          claudeAssistant(
            "m_sub",
            [{ type: "tool_use", id: "tu_b", name: "Bash", input: {} }],
            "tu_agent",
          ),
        ],
      },
      opencode: {
        stream: [
          {
            type: "tool_use",
            sessionID: "ses_main",
            part: {
              callID: "c_task",
              tool: "subagent",
              state: {
                status: "completed",
                input: { description: SUBAGENT_LABEL },
                metadata: { sessionID: "ses_child", status: "completed" },
              },
            },
          },
          opencodeTool("completed", "ses_child"),
        ],
      },
      kiro: {
        unsupported: "runs.ts files every kiro ACP update under the main agent",
        stream: [kiroToolCall(REF, "read")],
      },
    },
    holds: (run) => {
      expect(Object.values(run.agents).map((agent) => agent.label)).toEqual([SUBAGENT_LABEL]);
      expect(run.toolMix).toHaveLength(1);
      expect(Object.values(run.toolMix[0] ?? {})).toEqual([1]);
    },
    absent: (run) => expect(run.agents).toEqual({}),
  },
  {
    name: "a compaction is an event and splits the tool mix",
    clis: {
      claude: {
        stream: [
          claudeToolUse("a1", "Read"),
          {
            type: "system",
            subtype: "compact_boundary",
            compact_metadata: { trigger: "auto", pre_tokens: 9, post_tokens: 3 },
          },
          claudeToolUse("a2", "Edit"),
        ],
      },
      opencode: {
        unsupported: "runs.ts reads no compaction event from opencode run --format json",
        stream: [opencodeTool("completed")],
      },
      kiro: {
        stream: [
          kiroToolCall("t1", "read"),
          kiro({ sessionUpdate: "compaction_update", compactionId: "c1", status: "completed" }),
          kiroToolCall("t2", "edit"),
        ],
      },
    },
    holds: (run) => {
      expect(run.compactions).toBe(1);
      expect(run.events.filter((event) => event.kind === "compact")).toHaveLength(1);
      expect(run.toolMix.map((segment) => Object.keys(segment).length)).toEqual([1, 1]);
    },
    absent: (run) => expect(run.compactions).toBeNull(),
  },
  {
    name: "requests and context sizes are the main agent's, one per API request",
    clis: {
      claude: {
        stream: [
          claudeRequest("m1", FIRST_REQUEST),
          claudeRequest("m1", FIRST_REQUEST),
          claudeRequest("m_sub", SUBAGENT_REQUEST, "tu_agent"),
          claudeRequest("m2", PEAK_REQUEST),
          claudeRequest("m_notice", NO_USAGE),
          claudeRequest("m3", LAST_REQUEST),
        ],
      },
      opencode: {
        stream: [
          opencodeRequest("ses_main", FIRST_REQUEST),
          opencodeRequest("ses_child", SUBAGENT_REQUEST),
          opencodeRequest("ses_main", PEAK_REQUEST),
          opencodeRequest("ses_main", NO_USAGE),
          opencodeRequest("ses_main", LAST_REQUEST),
        ],
      },
      kiro: {
        unsupported: "kiro-cli's stream reports credits, never the tokens of a request",
        stream: [{ type: "metadata", data: { meteringUsage: [{ value: 0.1, unit: "credit" }] } }],
      },
    },
    holds: (run) =>
      expect([run.requests, run.firstContext, run.peakContext]).toEqual([
        REQUESTS,
        FIRST_CONTEXT,
        PEAK_CONTEXT,
      ]),
    absent: (run) =>
      expect([run.requests, run.firstContext, run.peakContext]).toEqual([null, null, null]),
  },
  {
    name: "a subagent's own cost is separated from the total",
    clis: {
      claude: {
        unsupported: "claude prices a run by model, and both agents can use one model",
        stream: [
          claudeAssistant("m_sub", [{ type: "text", text: "hi" }], "tu_agent"),
          { type: "result", result: "done", total_cost_usd: RUN_COST },
        ],
      },
      opencode: {
        stream: [
          { type: "step_finish", sessionID: "ses_main", part: { cost: 0.3, tokens: {} } },
          { type: "step_finish", sessionID: "ses_child", part: { cost: 0.2, tokens: {} } },
        ],
      },
      kiro: {
        unsupported: "kiro streams no subagent id, and reports credits",
        stream: [{ type: "metadata", data: { meteringUsage: [{ value: 0.1, unit: "credit" }] } }],
      },
    },
    holds: (run) => {
      expect(run.cost).toBeCloseTo(RUN_COST, CREDIT_PRECISION);
      expect(run.subCost).toBeCloseTo(SUBAGENT_COST, CREDIT_PRECISION);
    },
    absent: (run) => expect(run.subCost).toBeNull(),
  },
  {
    name: "a subagent's compaction is counted apart from the main agent's",
    clis: {
      claude: {
        stream: [
          {
            type: "system",
            subtype: "compact_boundary",
            parent_tool_use_id: "tu_agent",
            compact_metadata: { trigger: "auto", pre_tokens: 9, post_tokens: 3 },
          },
        ],
      },
      opencode: {
        unsupported: "runs.ts reads no compaction event from opencode run --format json",
        stream: [opencodeTool("completed", "ses_child")],
      },
      kiro: {
        unsupported: "kiro streams no subagent id",
        stream: [
          kiro({ sessionUpdate: "compaction_update", compactionId: "c1", status: "completed" }),
        ],
      },
    },
    holds: (run) => expect([run.compactions, run.subCompactions]).toEqual([0, 1]),
    absent: (run) => expect(run.subCompactions).toBeNull(),
  },
];

const root = makeRoot();
afterAll(() => removeRoot(root));

const runId = (behaviour: number, harness: number): string =>
  `2026-12-21T10-00-00Z-${behaviour * HARNESSES.length + harness + 1}`;

const files: Record<string, string> = {};
for (const [b, behaviour] of BEHAVIOURS.entries()) {
  for (const [h, harness] of HARNESSES.entries()) {
    const head = { alphonse: "run", source: "stage", harness, job: "fx-1", pid: 999_999_999 };
    const end = { alphonse: "end", exit: 0, end: "2026-12-21T10:01:00Z" };
    files[`${runId(b, h)}.jsonl`] = `${[head, ...behaviour.clis[harness].stream, end]
      .map((event) => JSON.stringify(event))
      .join("\n")}\n`;
  }
}

const runs: Record<string, Run> = answer(
  inRoot(
    root,
    `import { mkdirSync, writeFileSync } from "node:fs";
     import { join } from "node:path";
     import { RUNS_DIR, runDetail, runFinalText } from ${src("job/runs.ts")};
     mkdirSync(RUNS_DIR, { recursive: true });
     const files = ${JSON.stringify(files)};
     const out = {};
     for (const [name, text] of Object.entries(files)) {
       const path = join(RUNS_DIR, name);
       writeFileSync(path, text);
       out[name.replace(".jsonl", "")] = { ...runDetail(name.replace(".jsonl", "")), final: runFinalText(path) };
     }
     console.log(JSON.stringify(out));`,
  ),
);

for (const [b, behaviour] of BEHAVIOURS.entries()) {
  for (const [h, harness] of HARNESSES.entries()) {
    const cli = behaviour.clis[harness];
    const runOf = (): Run => {
      const run = runs[runId(b, h)];
      if (!run) {
        throw new Error(`no run was read for ${harness}: ${behaviour.name}`);
      }
      return run;
    };
    if ("unsupported" in cli) {
      test(`${harness} cannot: ${behaviour.name} (${cli.unsupported})`, () => {
        expect(behaviour.absent).toBeDefined();
        behaviour.absent?.(runOf());
      });
    } else {
      test(`${harness}: ${behaviour.name}`, () => behaviour.holds(runOf()));
    }
  }
}

test("every behaviour covers every CLI, and every unsupported entry gives a reason", () => {
  for (const behaviour of BEHAVIOURS) {
    expect(Object.keys(behaviour.clis).toSorted()).toEqual(HARNESSES.toSorted());
    for (const cli of Object.values(behaviour.clis)) {
      expect("unsupported" in cli ? cli.unsupported.length : 1).toBeGreaterThan(0);
    }
  }
});
