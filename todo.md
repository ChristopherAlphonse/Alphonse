What you heard is a collection of techniques for building **more reliable software, catching regressions, and improving AI coding agents.**

They're actually quite connected. Some are software engineering principles, some are testing strategies, some are code quality controls, and one is an AI training technique.

I'll break them down, explain why they matter, and show how they fit into an engineering workflow.

# **1. Group Relative Policy Optimization (GRPO)**

AI / Machine learning

**GRPO stands for Group Relative Policy Optimization.**

It's a reinforcement learning technique used to train large language models.

The basic idea is to generate multiple answers to the same problem, evaluate them, and compare their performance against one another.

For example, imagine an AI model solving a programming problem.

1. Give the model a coding problem.
2. Generate 8 different solutions.
3. Run each solution against tests.
4. Assign rewards based on correctness, quality, and other criteria.
5. Compare each solution against the group's average reward.
6. Update the model to favor better-performing solutions.

The important distinction is that GRPO evaluates solutions relative to other solutions in the same group, rather than relying on a separate value model to estimate how good each action is.

**Why it matters for coding agents:**

You could use this general approach to train agents to:

- Produce code that passes tests.
- Find and fix bugs.
- Avoid unnecessary complexity.
- Follow repository conventions.
- Produce better patches with fewer regressions.

GRPO is not a code review methodology. It's a model-training technique.

# **2. SOLID principles in code review**

Software architecture

SOLID is a collection of five object-oriented design principles.

These principles help reviewers identify code that is difficult to maintain, extend, or test.

| Principle | Meaning               | What to look for in reviews                                                        |
| --------- | --------------------- | ---------------------------------------------------------------------------------- |
| S         | Single Responsibility | Does a class have too many unrelated responsibilities?                             |
| O         | Open/Closed           | Can behavior be extended without constantly modifying existing code?               |
| L         | Liskov Substitution   | Can implementations replace their parent types without breaking expectations?      |
| I         | Interface Segregation | Are consumers forced to depend on methods they don't need?                         |
| D         | Dependency Inversion  | Do high-level modules depend on abstractions rather than concrete implementations? |

**Example:**

Imagine a single `UserService` that:

- Creates users.
- Sends emails.
- Generates invoices.
- Calculates taxes.
- Handles database transactions.

That's a potential Single Responsibility Principle violation.

You might separate those responsibilities into smaller services.

However, don't blindly split everything into classes. SOLID is a set of design guidelines, not a requirement to create abstractions everywhere.

For code reviews, the real question is:

*Does this change introduce unnecessary coupling, responsibilities, or dependencies that will make future changes harder?*

# **3. Unit tests**

Testing

Unit tests verify individual pieces of functionality in isolation.

For example:

```
function calculateTax(amount: number, rate: number): number {
  return amount * rate;
}
```

A unit test:

```
import { expect, test } from "bun:test";

test("calculates tax correctly", () => {
  expect(calculateTax(100, 0.2)).toBe(20);
});
```

You want to test:

- Normal inputs.
- Boundary conditions.
- Invalid inputs.
- Unexpected values.
- Error handling.
- Edge cases.

**The goal:** Catch logic errors before they spread into other parts of the application.

A good unit test should be fast, deterministic, and focused on one behavior.

# **4. Integration tests**

Testing

Unit tests verify individual components. Integration tests verify that multiple components work correctly together.

Imagine your invoice application:

```
Create Invoice
      |
      v
Validate Input
      |
      v
Save to Database
      |
      v
Generate PDF
      |
      v
Send Email
```

An integration test might verify that:

1. An invoice can be created.
2. The invoice is correctly persisted.
3. The PDF is generated.
4. The email service receives the correct invoice information.

This catches problems that isolated unit tests might miss.

For example:

- Incorrect database queries.
- Transaction failures.
- Incorrect serialization.
- Components disagreeing about data structures.
- Broken integrations between services.

**Important:** Integration tests should use realistic dependencies where possible. Mocking every dependency defeats much of their purpose.

# **5. Golden files (snapshot testing)**

Regression testing

This is particularly useful for preventing accidental changes to existing behavior.

A golden file is an approved reference output that your application compares against future output.

Imagine your application generates an invoice PDF or JSON document.

You generate the output once, review it, and save it as the expected result.

```
tests/
  fixtures/
    expected-invoice.json
```

Your test then compares the newly generated output against that reference.

Conceptually:

```
const actual = generateInvoice(input);
const expected = readGoldenFile("expected-invoice.json");

expect(actual).toEqual(expected);
```

If someone changes the invoice generation logic and accidentally removes a field, changes formatting, or alters calculations, the test catches it.

Golden files are particularly useful for:

- API responses.
- JSON serialization.
- Compiler output.
- HTML rendering.
- PDF generation.
- CLI output.
- Complex transformations.
- Large structured datasets.

**One important rule:** Never automatically approve every changed golden file. That defeats the purpose. Review the diff before updating the expected output.

# **6. Reducing oversized files**

Maintainability / Refactoring

I suspect the phrase you heard was either *reducing file size* or *reducing large files*.

In software engineering, this usually means breaking oversized source files into smaller, logically organized modules.

For example:

**Before:**

```
src/
  invoice.ts       2,400 lines
```

This file handles:

- Invoice creation.
- Invoice validation.
- Tax calculations.
- Database operations.
- PDF generation.
- Email notifications.
- Payment status updates.

**After:**

```
src/invoice/
  invoice.service.ts
  invoice.validation.ts
  invoice.tax.ts
  invoice.repository.ts
  invoice.pdf.ts
  invoice.email.ts
  invoice.status.ts
```

Why do this?

- Smaller files are easier to understand.
- Agents can work on individual modules with less context.
- Code reviews become more focused.
- Dependencies and responsibilities become clearer.
- Changes are less likely to interfere with unrelated functionality.

However, **line count alone is not a reason to split a file**.

A 1,000-line file containing a cohesive data table might be perfectly reasonable. A 200-line file with six unrelated responsibilities might be a problem.

The objective is cohesion, not an arbitrary maximum line count.

# **7. Deterministic linters**

Static analysis / Quality enforcement

This is one of the most useful concepts for automated development workflows.

A deterministic linter produces the same result when given the same source code and configuration.

It doesn't randomly change its mind, depend on subjective interpretation, or produce different results depending on which AI agent runs it.

For example:

```
const user = await getUser();

if (user == null) {
  return;
}

console.log(user);
```

A linter might enforce rules such as:

- No unused variables.
- No floating promises.
- No unsafe type assertions.
- No explicit `any`.
- No unreachable code.
- No unnecessary conditions.
- No inconsistent imports.
- No swallowed errors.

You can configure violations as either warnings or errors.

For example:

```
{
  "rules": {
    "no-console": "warn",
    "no-unused-vars": "error",
    "no-floating-promises": "error"
  }
}
```

This is illustrative configuration, not a drop-in configuration for every linter.

**Why deterministic linters matter for AI agents:**

Imagine five different agents working on your repository.

Without automated enforcement, each agent might have a different interpretation of acceptable code.

With deterministic checks:

```
Agent writes code
      |
      v
TypeScript compiler
      |
      v
Oxlint
      |
      v
Formatter check
      |
      v
Tests
      |
      v
Pass or reject
```

The repository becomes the authority on code quality, rather than the agent's opinion.

This is particularly useful with tools like Oxlint, ESLint, TypeScript, and Prettier.

One distinction: a linter can be deterministic without being comprehensive. Passing lint does not prove that code is correct.

# **8. How all these concepts fit together**

Here's where the discussion gets interesting.

These aren't isolated techniques. They form a quality assurance system.

## **Software quality pipeline**

**1. Architecture**

SOLID principles, modularity, cohesion, manageable file sizes

**2. Static analysis**

Deterministic linters, formatting, type checking

**3. Automated testing**

Unit tests, integration tests, golden files

**4. Code review**

Correctness, security, regressions, maintainability

**5. Verified change**

All required checks pass before merging

GRPO sits outside this pipeline. It is a way to train AI models to improve their outputs using reward signals. Tests and linters can provide some of those signals.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://rlhfbook.com\&sz=32)

RLHF Book+2



# **9. What I'd take away for AI coding agents**

If you're building a software factory where agents independently implement, review, and commit code, I'd prioritize these practices:

| Practice                | Enforcement                                  |
| ----------------------- | -------------------------------------------- |
| SOLID principles        | Code review rules                            |
| Small, cohesive modules | Architecture checks and review               |
| Unit tests              | Automated test runner                        |
| Integration tests       | CI pipeline                                  |
| Golden files            | Regression test suite                        |
| Deterministic linting   | CI pipeline, blocking errors                 |
| Type safety             | TypeScript compiler                          |
| GRPO                    | Model training, not repository configuration |

I'd also add three things to that list:

1. **Mutation testing:** Deliberately introduce bugs into code to see whether your tests catch them. A test suite that passes isn't necessarily a test suite that detects defects.
2. **Property-based testing:** Generate many inputs automatically and verify that important properties always hold. Particularly useful for calculations, parsers, serialization, and validation.
3. **Dependency auditing:** Automatically detect vulnerable, outdated, or problematic dependencies.

My biggest recommendation: don't just tell agents to write good code. Give them objective, executable conditions that their work must satisfy.

For example:

```
A change cannot be considered complete until:

- TypeScript compilation passes.
- Linting passes with zero errors.
- Formatting checks pass.
- Relevant unit tests pass.
- Relevant integration tests pass.
- Regression tests pass.
- No existing tests have been weakened or removed.
- The code review finds no unresolved critical issues.
```

**One final distinction worth remembering:** Passing all these checks does not automatically mean good software. Tests can be incomplete, linters can miss architectural problems, and agents can satisfy checks while introducing unnecessary complexity.

The goal is to combine automated verification with meaningful human or agent code review.

That's the difference between an agent that merely produces code and an engineering system that produces verifiably maintainable software.



I agree with the direction. A senior/principal-level code review should not generate comments just to demonstrate that someone inspected the code.

The goal should be **high-signal engineering feedback, not comment volume.**

A good review comment should identify something that materially affects correctness, reliability, security, performance, maintainability, or the ability to evolve the system safely.

I'd change the review standard to the following:

### **What deserves a review comment**

1. **Correctness:** Incorrect behavior, broken invariants, invalid assumptions, edge cases, data corruption.
2. **Concurrency:** Race conditions, check-then-act problems, unsafe shared state, missing synchronization.
3. **Reliability:** Swallowed errors, incomplete cleanup, leaked resources, missing rollback, partial failures.
4. **Security:** Trust-boundary violations, authorization gaps, injection risks, secret exposure.
5. **Architecture:** Abstraction leaks, inappropriate coupling, violated boundaries, designs that make future changes unnecessarily dangerous.
6. **Performance:** Unnecessary allocations, algorithmic inefficiency, N+1 operations, avoidable I/O, resource exhaustion.
7. **Testing:** Missing tests for critical behavior, inadequate regression coverage, nondeterministic tests.

### **What should NOT generate comments**

- Formatting or stylistic preferences already handled by linters.
- Naming suggestions without a concrete problem.
- Suggestions to refactor working code just because another pattern exists.
- Hypothetical problems without a credible failure scenario.
- Praise, summaries, or explanations of what the code does.
- Nitpicks and personal preferences.
- Duplicate findings covering the same underlying defect.

### **The standard for every comment**

A finding must establish:

- **Evidence:** What specifically is wrong?
- **Impact:** What breaks, and under what conditions?
- **Root cause:** Why does the implementation permit this?
- **Remediation:** What is the smallest appropriate correction?

A comment should explain the problem, not dictate an unnecessarily specific implementation.

My strongest rule would be:

> If you cannot demonstrate a concrete engineering consequence, do not produce a review comment.

And another:

> One root cause, one finding. Never split a single underlying defect into multiple comments.

I would also make the reviewer aggressively prioritize findings. A genuine data-loss vulnerability deserves attention. A minor maintainability concern should never compete with it.

**I want Alphonse to behave like an experienced principal engineer reviewing production software, not an AI trying to prove it found something wrong.**

I haven't been able to retrieve the actual `comment.md` contents yet, so I won't pretend this is a revision of your existing skill. If you provide that file, I can rewrite it around this standard.
