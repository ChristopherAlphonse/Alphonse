# Building an AI Agent Harness From Scratch: From an Empty Loop to a Production-Ready Coding Agent

_Understanding the tools, context management, guardrails, and orchestration that turn a language model into a reliable agent._

## Introduction

Most developers interact with AI through an existing harness. Tools like Claude Code, Codex, Cursor, and OpenCode provide an environment where language models can read files, execute commands, modify code, and complete complex tasks.

But what actually makes these systems work?

A language model, by itself, only generates language. It doesn't inherently know how to access your filesystem, execute a command, remember previous sessions, or ask permission before performing a destructive operation.

The harness provides everything around the model that makes these capabilities possible.

In this article, we'll explore how to build a coding agent harness from first principles, starting with a simple conversation loop and gradually introducing the components needed to make it useful.

By the end, we'll have explored:

1. Tool execution and tool registries.
2. Context management, caching, and compaction.
3. Usage budgets and permission gates.
4. Multi-phase execution and subagents.
5. Running local models.
6. Reusing the harness for different domains.
7. Building versus buying managed agent infrastructure.

The goal isn't to recreate an existing coding agent. It's to understand the engineering behind one.

## 1. What Is an Agent Harness?

An agent harness is the infrastructure surrounding a language model that allows it to perform useful work.

Think of the model as the reasoning engine. The harness is responsible for everything that allows that reasoning to interact with the outside world.

A useful way to understand a modern harness is through three fundamental components.

### Tools

Tools extend the model's capabilities beyond generating text.

For a coding agent, these might include:

- Reading files.
- Writing and editing files.
- Listing directories.
- Executing shell commands.
- Running tests.
- Inspecting Git changes.

Without tools, a model can explain how to modify a file but cannot actually modify it.

### Context management

Agents need to maintain useful information throughout a task.

This includes conversation history, tool calls, tool results, system instructions, and other information required to complete the task.

Context management determines what information stays available, what gets cached, and when older information should be compacted.

### Guardrails

Guardrails constrain what an agent can do.

They prevent uncontrolled execution, excessive token consumption, and potentially destructive actions.

For example:

- Limit the number of execution steps.
- Set a maximum token budget.
- Require approval before deleting files.
- Prevent Git pushes without user consent.
- Stop execution when a task exceeds its budget.

These three components form the foundation of a practical agent harness.

## 2. Why a Language Model Needs a Harness

Using a language model directly exposes several problems that existing AI applications normally hide.

### Context loss

A model doesn't automatically retain information between independent sessions.

Even within a long conversation, important information can become difficult to retrieve as the context grows.

One technique discussed in the workshop is the canary technique.

The idea is simple: instruct the model to include a specific token in every response. If the model eventually stops producing that token, it can indicate that the conversation is becoming too long or that the original instruction is no longer being followed.

This isn't a replacement for proper context management, but it demonstrates how context degradation can become observable.

### Uncontrolled execution

Without execution limits, an agent can continue generating tokens and making tool calls indefinitely.

This creates two problems:

1. The task might never finish.
2. The cost of running the agent can grow unexpectedly.

### Missing permission boundaries

Consider asking an agent to clean up a file.

You might mean refactor the contents, remove unused code, or improve formatting.

An agent without appropriate safeguards might interpret the request as permission to delete the entire file.

A harness needs to establish boundaries between what an agent can do independently and what requires user approval.

This is the fundamental purpose of the harness: keeping the agent connected to the task, its constraints, and the user's intentions.

## 3. Start With an Empty Agent Loop

The simplest possible harness is just a loop:

1. Ask the user for input.
2. Send the input to the model.
3. Display the response.
4. Ask the user for another request.

In TypeScript, the general structure looks like this:

```typescript
while (true) {
  const input = await askUser();

  if (!input) continue;

  messages.push({
    role: "user",
    content: input,
  });

  const response = await model.messages.create({
    model: "your-model",
    messages,
  });

  messages.push({
    role: "assistant",
    content: response.content,
  });

  display(response.content);
}
```

This is enough to establish a conversation with a model.

However, it isn't a useful coding agent yet.

The model cannot inspect the repository, understand the project structure, or modify files. It can only respond based on the information provided in the conversation.

That leads us to the first major addition: tools.

## 4. Give the Agent Tools

A coding agent needs access to its working environment.

The first tool we'll introduce is `read_file`.

A tool generally needs three things:

- A name.
- A description.
- An input schema.

It also needs an implementation that executes when the model requests it.

For example:

```typescript
const tools = [
  {
    name: "read_file",
    description: "Read the contents of a text file",
    input_schema: {
      type: "object",
      properties: {
        path: {
          type: "string",
        },
      },
      required: ["path"],
    },
  },
];
```

The model receives the tool definition as part of its available context.

When it determines that it needs to inspect a file, it returns a tool-use request containing the tool name and arguments.

The harness then executes the corresponding function and returns the result to the model.

This creates a new interaction pattern:

1. The user submits a request.
2. The model decides whether to call a tool.
3. The harness executes the requested tool.
4. The harness sends the tool result back to the model.
5. The model continues reasoning.
6. The process repeats until the model finishes.

### The agent loop

The important distinction is that an agent is itself a loop.

A simplified implementation looks like this:

```typescript
async function runAgent() {
  while (true) {
    const response = await callModel(messages);

    messages.push({
      role: "assistant",
      content: response.content,
    });

    if (response.stop_reason !== "tool_use") {
      break;
    }

    const results = await runTools(response.content);

    messages.push({
      role: "user",
      content: results,
    });
  }
}
```

When the model requests a tool, the harness executes it and appends the corresponding tool result to the conversation.

This is important because the model needs to see the result before deciding what to do next.

The conversation effectively becomes:

```text
System prompt
    |
User request
    |
Assistant tool call
    |
Tool execution
    |
Tool result
    |
Assistant tool call
    |
Tool execution
    |
Tool result
    |
Assistant final response
```

There are actually two loops now:

- The outer harness loop handles communication with the user.
- The inner agent loop handles communication between the model and its tools.

The harness loop contains the agent loop.

## 5. Build a Tool Registry

A single tool is easy to implement.

A real coding agent needs many tools, and maintaining individual conditional statements for every tool quickly becomes difficult.

Instead, introduce a tool registry.

Each tool contains its own metadata and execution function.

```typescript
const tools = [
  {
    name: "read_file",
    description: "Read a file",
    arguments: {
      path: "string",
    },
    execute: readFile,
  },
  {
    name: "write_file",
    description: "Write a file",
    arguments: {
      path: "string",
      content: "string",
    },
    execute: writeFile,
  },
  {
    name: "list_files",
    description: "List repository files",
    arguments: {
      path: "string",
    },
    execute: listFiles,
  },
];
```

Now tool execution becomes straightforward:

```typescript
async function runTool(name, args) {
  const tool = tools.find((item) => item.name === name);

  if (!tool) {
    throw new Error(`Unknown tool: ${name}`);
  }

  return await tool.execute(args);
}
```

This approach gives us a central place to define and manage the agent's capabilities.

It also makes the harness easier to extend.

Adding a new capability no longer requires modifying the entire execution loop. We simply register another tool.

At this point, the agent can inspect files, understand the repository, and create or modify files.

But giving an agent more capabilities introduces another problem: control.

## 6. Add Guardrails: Budgets and Permission Gates

An agent with filesystem access and shell execution can do meaningful work.

It can also do significant damage.

A useful harness needs two types of guardrails.

### Usage budgets

The first type controls how much work an agent can perform.

For example, the workshop implementation used:

| Limit                 | Maximum |
| --------------------- | ------: |
| Execution steps       |      25 |
| Total tokens per task | 300,000 |

The harness tracks usage and checks whether the agent has exceeded its limits.

Conceptually:

```typescript
const budget = {
  steps: 0,
  tokens: 0,
  maxSteps: 25,
  maxTokens: 300_000,
};

function checkBudget() {
  if (budget.steps >= budget.maxSteps) {
    throw new Error("Step budget exceeded");
  }

  if (budget.tokens >= budget.maxTokens) {
    throw new Error("Token budget exceeded");
  }
}
```

Every model request and tool execution contributes to the appropriate usage counters.

When a limit is reached, the harness stops execution rather than allowing the agent to continue indefinitely.

### Permission gates

The second type of guardrail controls which operations require approval.

Some operations are relatively safe:

- Reading files.
- Listing directories.
- Searching code.

Others can have significant consequences:

- Deleting files.
- Executing destructive shell commands.
- Modifying important configuration.
- Pushing code to a remote repository.

The harness can maintain a list of tools that require approval before execution.

```typescript
const askFirst = ["delete_file", "run_destructive_command", "git_push"];
```

Before executing a requested tool, the harness checks whether it requires permission.

If approval is required, the user is asked to confirm.

If the user declines, the harness returns that decision to the model as a tool result.

This allows the model to adjust its approach rather than assuming the operation succeeded.

The distinction is important: permission checks shouldn't simply exist in the system prompt. They should be enforced by the harness itself.

## 7. Context Management: Caching and Compaction

Once an agent can use tools, the conversation starts growing quickly.

Every tool call and every tool result becomes part of the conversation history.

Imagine an agent reading an entire repository.

It might generate dozens of tool calls and thousands of lines of output.

If the harness sends the entire conversation history with every request, the amount of input processed grows substantially.

This creates a major cost problem.

There are two important techniques to address it: prompt caching and context compaction.

### Prompt caching

Prompt caching allows previously processed context to be reused instead of repeatedly processing the same information.

For example, consider a conversation containing:

- System instructions.
- Tool definitions.
- Previous user messages.
- Assistant tool calls.
- Tool results.

Without caching, the model provider may need to process this historical context again on subsequent requests.

With caching, supported providers can reuse previously processed portions of the conversation.

The next request can then focus on the new information rather than repeatedly processing the entire history.

In the workshop, Anthropic's ephemeral prompt caching was used.

The conceptual flow looks like this:

```text
Request A:
System prompt + Conversation history
                |
                v
           Cache A

Request B:
Cache A + New user message
                |
                v
           Cache B

Request C:
Cache B + New user message
                |
                v
           Cache C
```

This can significantly reduce the cost of repeated context processing.

The workshop demonstrated a substantial reduction in token spending, with an approximate two-to-three-times difference in the comparison.

The exact savings depend on the provider, model, cache eligibility, and request structure.

For long-running coding agents, prompt caching should be considered a fundamental optimization rather than an optional improvement.

### Context compaction

Caching doesn't eliminate the problem of context growing indefinitely.

Eventually, the conversation may approach the model's context limits or become unnecessarily expensive.

This is where compaction becomes important.

Compaction summarizes or reduces older context so the agent can continue working without carrying the entire conversation forward.

The workshop demonstrated automatic compaction using a threshold of approximately 90,000 input tokens.

The reasoning was specific to the model pricing being demonstrated: crossing 100,000 input tokens introduced a significantly higher pricing tier.

The broader principle is that compaction should happen before reaching expensive thresholds, not simply when the context window is almost full.

A million-token context window doesn't mean you should use all one million tokens.

### Limit oversized tool results

Tool results can also become a major source of context growth.

A poorly designed file-reading tool could return an enormous document in one response.

The harness should impose a maximum result size.

If a result exceeds that limit, it can be truncated and the model can be instructed to request a smaller section.

For example:

```text
Tool result exceeded the maximum size.

Please request a smaller portion
of the file.
```

This is another example of the harness guiding the agent rather than blindly accepting every response.

## 8. Break Long Tasks Into Phases and Subagents

Even with caching and context management, long-running tasks can become unreliable.

A model may perform individual steps correctly but still fail to complete the overall objective.

The workshop presented an experiment involving a 120-step task.

The reported results were:

| Execution strategy        | Success rate |
| ------------------------- | -----------: |
| One continuous agent loop |          29% |
| Ten independent phases    |          85% |

The phased approach divided the work into ten phases, each containing twelve tasks.

Each phase received a more focused context, completed its assigned work, and produced a result for the next stage.

A lead agent coordinated the overall process.

### How phases work

Instead of asking one agent to complete a large task from beginning to end, the lead agent:

1. Breaks the task into smaller parts.
2. Assigns each part to a phase.
3. Executes each phase with focused context.
4. Reviews the results.
5. Passes relevant information to the next phase.
6. Aggregates the final results.

Conceptually:

```text
             Lead Agent
                  |
        +---------+---------+
        |         |         |
     Phase 1   Phase 2   Phase 3
        |         |         |
     Result    Result    Result
        |         |         |
        +---------+---------+
                  |
            Final Result
```

Each phase has a defined responsibility and doesn't need to carry the entire conversation history.

This reduces the amount of irrelevant context each agent must process.

It also makes failures easier to isolate.

If one phase fails, the system can identify which part of the workflow needs attention instead of restarting an enormous conversation.

The important takeaway is that breaking work into smaller phases can improve reliability, not just execution speed.

## 9. Make the Harness Model-Agnostic

Once the harness is built, an interesting opportunity appears.

The tools, context management, and guardrails aren't inherently tied to a particular language model.

The model is only one component of the system.

In the workshop, the harness was switched from a hosted Anthropic model to IBM Granite running locally through Ollama.

The demonstration ran without an internet connection.

The local model was smaller and less capable than the hosted model, but it could still interact with the filesystem and execute the tools provided by the harness.

This illustrates an important architectural principle:

**The harness and the model should be separate components.**

A model adapter can provide a consistent interface regardless of whether the underlying model is:

- A hosted commercial model.
- An open-source model.
- A locally running model.
- A custom-trained model.

This separation gives developers more flexibility.

It also makes it possible to deploy agents in environments where external API access isn't permitted, such as certain enterprise or air-gapped environments.

## 10. Change the Domain Without Rebuilding Everything

A coding agent is only one type of agent.

The same architectural foundation can support other applications.

For example, consider converting the coding harness into a browser automation agent.

The coding agent uses tools such as:

- Read file.
- Write file.
- List files.
- Execute shell commands.

A browser agent instead needs:

- Navigate to a webpage.
- Read page content.
- Extract information.
- Click elements.
- Enter text.
- Interact with browser sessions.

The tools change, but most of the underlying harness can remain the same.

Context management, caching, execution loops, and other infrastructure can be reused.

Guardrails also change to reflect the new domain.

For example, browser agents may need permission before submitting forms or performing actions that cannot easily be undone.

The same principle applies to financial agents, customer support agents, and other specialized systems.

The harness is domain-specific, but much of its underlying infrastructure is reusable.

## 11. Build or Buy: Managed Agent Infrastructure

At this point, we have a working harness.

But should every engineering team build its own?

Not necessarily.

Managed agent infrastructure is becoming an alternative to maintaining the entire execution loop yourself.

The workshop demonstrated Anthropic's Managed Agents as an example.

Instead of implementing the entire agent lifecycle, developers provide:

- The model.
- System instructions.
- Tool definitions.
- The execution environment.

The managed service handles much of the underlying agent execution and infrastructure.

This introduces an important architectural decision: which parts should you own, and which parts should you delegate?

### What you should build

Some components are closely tied to your business and should remain under your control.

**Tool registry**

Your tools represent the capabilities of your application and the operations your business needs.

An external provider cannot fully understand your domain-specific workflows.

**Permission gates**

You need to determine which actions require user approval and which can execute independently.

These decisions are closely connected to your business rules.

**Phases and subagents**

Your application knows how work should be divided and which tasks depend on others.

You should own that orchestration logic.

**Budgets and checkpoints**

Different workloads have different resource requirements.

A browser agent, for example, may encounter enormous URLs, tracking parameters, and page content that require specialized context management.

### What you might buy

Other components are more closely related to infrastructure and durable execution.

Consider solutions such as:

- Temporal.
- Inngest.
- Restate.

These systems focus on reliable execution, workflow persistence, retries, and handling failures.

Building durable execution infrastructure yourself can introduce significant complexity.

Network failures, process restarts, retries, and state recovery are difficult problems to solve correctly.

For many teams, using established infrastructure makes more sense than maintaining these systems independently.

The general principle is straightforward:

Build the business-specific parts of your harness. Consider buying the infrastructure that makes execution durable and reliable.

## 12. Practical Takeaways

There are several important lessons from building a harness from scratch.

### You don't always need a bigger model

A better harness can improve the quality and reliability of an agent without requiring a more expensive model.

Tools, context management, and execution constraints can make a substantial difference.

The workshop's earlier demonstration compared a smaller model with a more capable model and showed how a well-designed harness could narrow the gap in task outcomes.

### Compact context before it becomes expensive

A large context window is not a reason to ignore context management.

Track token consumption, understand pricing thresholds, cache repeated context, and compact before costs become excessive.

### Never let the agent bypass the user

The harness must enforce permission boundaries.

Before performing destructive or irreversible operations, the system should yield control to the user.

### Evals should come before production

Before exposing an agent to real users, you need a way to measure whether it behaves reliably.

This is where evaluations, or evals, become important.

A harness can have excellent tools and guardrails but still produce inconsistent results.

Evals help establish whether the agent actually completes its intended tasks successfully.

## 13. What's Next? Software Factories

Reliable harnesses create an opportunity beyond individual agents.

If an agent can consistently complete tasks, follow constraints, and request approval when necessary, we can begin connecting multiple agents into larger automated workflows.

This leads to the idea of a software factory.

A software factory is a collection of coordinated processes and agents that can take work through a defined production pipeline.

Instead of manually directing every step, a system can:

1. Receive a software requirement.
2. Break it into smaller tasks.
3. Assign tasks to specialized agents.
4. Execute development and verification.
5. Review the results.
6. Deliver the completed work.

The factory depends on the reliability of its underlying harnesses.

If individual agents cannot reliably execute their responsibilities, connecting more of them together only multiplies the problems.

### The idea of a super harness

The next possible evolution is a higher-level harness that can select and coordinate other specialized harnesses.

For example:

- A coding request invokes a coding harness.
- A research request invokes a browser or research harness.
- A financial request invokes a financial harness.
- A complex workflow coordinates several specialized harnesses.

Rather than forcing one agent to handle every domain, the system selects the appropriate execution environment for the task.

This is a possible direction for more general-purpose agent systems.

The important prerequisite is having specialized harnesses that are reliable enough to trust.

## Conclusion

Building an AI agent doesn't require starting with a sophisticated framework.

You can begin with a simple conversation loop and introduce capabilities as the limitations become apparent.

Start with a model. Add tools so it can interact with the environment. Introduce a tool registry as the number of capabilities grows. Add budgets and permission gates to control execution. Implement caching and compaction to manage context. Finally, introduce phases and subagents to make longer tasks more reliable.

The result is more than a chatbot with access to tools.

It's an execution system designed around a specific domain, with the infrastructure needed to complete work reliably.

And perhaps the biggest takeaway is this: you don't have to remain a user of existing coding agents. You can build the systems behind them, understand their tradeoffs, and create something tailored to the problems you actually want to solve.
