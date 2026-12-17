# Task Sequencing Reference

## Contents

- [Task Ordering for TDD](#task-ordering-for-tdd)
- [Rich Task Descriptions](#rich-task-descriptions)
- [Plan MD Format](#plan-md-format)
- [Task Sizing](#task-sizing)
- [Dependency Patterns](#dependency-patterns)
- [Spike Tasks](#spike-tasks)
- [Verification Tasks](#verification-tasks)

## Task Ordering for TDD

Tasks within a tracer bullet must be ordered so each builds naturally on the previous, following TDD progression.

### Natural Progression

Tasks split a slice by behaviour along its path, never one task per layer. The first task makes the thinnest version of the slice run from its entry point, through every layer it needs, for the simplest case. Subsequent tasks add one behaviour along that path at a time, one test case at a time, following RED-GREEN-REFACTOR. A cross-cutting fix the path needs (a logging fix, a migration) is a task inside the slice, at the point the path needs it.

**Example ordering for a "user registration" TB** (demo: "sign up on the registration page and log in"; entry point: the registration page):
1. A new user signs up with a name and email and is stored (happy path, page to storage)
2. Reject a malformed email, shown on the page (error case)
3. Reject a duplicate user, shown on the page (constraint)
4. TB verification: open the registration page, sign up, log in (runs the slice's entry point)

**Wrong:** 1. user model, 2. registration API, 3. registration page. Nothing runs until the third task, and each task is a layer, not a behaviour.

Each task produces a commit with passing tests. The codebase is always in a working state.

### Test Infrastructure Before Features

If a task needs test utilities (factories, fixtures, helpers), create them as part of the first task that needs them, not as a separate "setup" task. Test infrastructure should emerge from need, not anticipation.

### Outside In, One Behaviour at a Time

Each task starts from the slice's entry point and works inward only as far as its one behaviour needs: the test names the behaviour the human sees, then the code behind it is written through whatever layers it touches. This mirrors how TDD works: define the expected behavior (test), then implement it. A task never covers one layer for every behaviour.

## Rich Task Descriptions

Each task description must be self-contained. A developer (or `/code`) should be able to pick up any task and work on it without reading other tasks.

### Required Elements

**Goal:** One sentence explaining what this task delivers. Not what it does, but what capability exists after completion.

**What to build:** Specific implementation details including:
- What files to create or modify
- What behavior to implement
- What patterns to follow (with references)

**Acceptance criteria:** Specific, testable conditions that define "done":
- Each criterion maps to one or more test cases
- Written as assertions, not descriptions
- Include both positive and negative cases where relevant

**Architecture docs:** Links to relevant architecture documents, design docs, or spike findings that provide context. Use markdown links: `[ARCHITECTURE.md](../../ARCHITECTURE.md)`.

**Files likely involved:** Guidance on which files are likely to be created or modified. This is advisory — the enumerate agent makes the final decision about test structure.

### What Makes a Good Task Description

A good task description answers these questions:
- What exists after this task that didn't exist before?
- How do I know it's done?
- Where can I learn more about the design decisions?
- What did the previous task build that I'm building on?

## Plan MD Format

The plan document uses markdown with checkboxes for progress tracking.

### Structure

```markdown
# Plan: Feature Name

> One-line summary of what this plan delivers.

## Design Decisions

- Key decision 1
- Key decision 2

---

### TB1: Name

**Goal:** What this TB delivers when complete.

**Demo:** What the human can run, see or use at the end of this TB.

**Entry point:** How it is run: the command, page, job or API call.

**Verification:** How the human checks this TB works end-to-end, by running its entry point.

---

- [ ] **Task 1: Title**

  Goal and implementation details...

  **Acceptance criteria:**
  - Criterion 1
  - Criterion 2

  Type: new_feature

---

- [ ] **Task 2: Title**

  ...

---

### TB2: Name

Depends on: TB1: Name
Adds: `path/to/new-module.ext`, new-stage

...
```

### Checkbox Convention

- `- [ ]` — Task not started or in progress
- `- [x]` — Task completed (tests pass, committed)

Checkboxes are the source of truth for progress. They are updated by the `/code` orchestrator after successful task completion.

### Task Separators

Use `---` between tasks for visual clarity. Each task is a self-contained block.

## Task Sizing

### One `/code` Session Per Task

Each task should be completable in a single `/code` invocation — one TDD cycle of enumerate, implement tests, implement code, refactor, commit.

### Test Case Count

A task with more than ~5-7 test cases is probably too large. Consider splitting:
- Split by behavior dimension (happy path vs error handling)
- Split by entity (if handling multiple related entities)
- Split by step along the slice's path (each step still runs from the entry point), never one task per layer

### When to Split

Split a task when:
- It has more than ~5-7 acceptance criteria
- It touches more than 3-4 files
- It requires multiple conceptually different changes
- The acceptance criteria span different concerns

### When NOT to Split

Keep a task whole when:
- Splitting would leave an incomplete feature
- The parts are tightly coupled (splitting creates coordination overhead)
- The task is small but has many trivial test cases (e.g., validation)

## Spike Tasks

When a tracer bullet includes a spike, the spike task comes first:

```markdown
- [ ] **Task N: Spike — Question to answer**

  Explore whether [technology/approach] can [requirement].

  **What to explore:**
  - Specific question 1
  - Specific question 2

  **Time box:** [duration]

  **Acceptance criteria:**
  - Question is answered with evidence
  - Findings are documented
  - Decision is made on how to proceed
```

Spike tasks use `/code` with task type `spike`. They produce findings that inform subsequent implementation tasks.

## Dependency Patterns

### Within a TB

Tasks within a TB are sequential — top to bottom. No explicit dependency markers needed. Each task assumes the previous one is complete.

### Between TBs

TBs declare dependencies via the `depends_on` field. This is handled at the TB level, not the task level. If TB3 depends on TB1 and TB2, all tasks in TB1 and TB2 must be complete before any task in TB3 starts.

In the plan a dependency is a `Depends on: <unit>` line between the unit's heading and its first task, naming the earlier unit's heading text exactly. pb stacks the unit on that unit's branch; without the line it builds the unit on the base, without the earlier work. A unit depends on at most one unit, so for TB3 above write `Depends on: TB2: ...` and give TB2 `Depends on: TB1: ...`. Each unit also lists what it adds (`Adds: <name>, <name>`: files, stages, modules), so `pb plan next <plan.md> --dry-run` can flag a later unit that names one of them with no `Depends on:` line leading to the unit that adds it.

### Verification Tasks

The verification task is always the last task in a TB. It depends on all prior tasks in the TB being complete. Its purpose is to confirm the TB delivers its stated goal.

## Verification Tasks

Every TB ends with a verification task. This is a first-class task, not an afterthought.

### What Verification Tasks Do

- Confirm the TB's goal is achieved: it runs the slice's entry point on the real path (the command, page, job or API call) and checks the slice's demo
- May include e2e tests, integration tests, or manual verification, as long as they run the real entry point
- Run the full test suite to check for regressions; the suite alone never verifies a slice
- Document what was verified and how

### Verification Task Format

```markdown
- [ ] **Task N: TB1 Verification**

  Verify the minimal end-to-end flow works, from the slice's entry point.

  **What to verify:**
  - Running [the entry point] shows [the demo]
  - Full test suite passes
  - [Specific E2E behavior 1]
  - [Specific E2E behavior 2]
  - No regressions in existing functionality
```

The type of verification (automated vs manual, e2e vs integration) is determined during execution based on what makes sense for the specific TB.
