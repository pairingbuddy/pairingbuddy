---
name: sequencing-tasks
description: Task sequencing principles for TDD-ready plans. Covers ordering for natural TDD progression, rich task descriptions, plan MD format with checkboxes, task sizing, and dependency patterns.
---

# Sequencing Tasks

Reference material for breaking tracer bullets into sequenced, self-contained tasks ready for `/pairingbuddy:code`.

## Contents

- [Quick Reference](#quick-reference) - Ordering, format, sizing at a glance
- [Detailed Patterns](./reference.md) - Deep dive with examples

## Quick Reference

### Task Ordering for TDD

1. Tasks follow the slice's behaviour, never one task per layer (a models task, then an API task, then a UI task): the first task makes the thinnest version of the slice's path run from its entry point
2. Subsequent tasks add one behaviour along that path at a time, one test case at a time
3. Each task builds naturally on the previous; a cross-cutting fix the path needs (logging, a migration) is a task here, where the path needs it
4. Verification task is always last in the TB: an automated check (a test, a browser check, a scripted run) that runs the slice's entry point on the real path and checks the slice's demo, never only the test suite
5. Every task leaves the whole test suite green, or pb cannot end it and the plan stops. A change that removes or renames something others still use (a table, a column, an API, a file) takes two steps: add the new one next to the old one and move its readers over, then remove the old one in a later task, once nothing reads it

### Rich Task Description Format

Each task must be self-contained — copyable to `/code` as-is:

- **Goal:** One sentence, what this task delivers
- **What to build:** Specific implementation details
- **Acceptance criteria:** Testable conditions that define done. pb checks each line before it ticks the task, so write a file condition so code can check it: "No `.py` file remains", "`path` is removed", "Nothing imports `name`"
- **Architecture docs:** Links to relevant docs for context
- **Files likely involved:** Guidance, not prescription
- **Type:** The task type, on its own line

Every task except a `[HUMAN]` task carries a `Type: <type>` line, where the type is one of `new_feature`, `bug_fix`, `refactoring`, `config_change` or `spike`.
The type is settled now, while the human reviews the plan: when the type of a task is unclear, ask the human at the plan review, never leave it for the run.
At run time the stated type is the task's type, so the run never stops to ask it.
`config_change` is for configuration or CI files only, in one step or several; any code or test work makes it another type.

### Plan MD Format

```markdown
### TB1: Name — Goal

**Demo:** What the human can run, see or use at the end of this TB.

**Entry point:** How it is run: the command, page, job or API call.

**Verification:** The automated check that this TB works end-to-end, by running its entry point.

- [ ] **Task 1: Title**

  Goal and details...

  Type: new_feature

  **Acceptance criteria:**
  - Criterion 1
  - Criterion 2

- [ ] **Task 2: Title**

  ...
```

### Human Tasks

pb runs the plan start to end with no human, so a plan holds at most one `[HUMAN]` task, and it is the plan's last task: the final human verification of what no test, browser check or scripted run can check, with exact steps.
A task whose title starts with `[HUMAN]` is a human task, written `- [ ] **Task N: [HUMAN] Title**`.
Write `[HUMAN]` exactly, uppercase and in brackets, right after `Task N:` or at the very start of the title.
No agent runs a human task, and it needs no task record.
`pb plan next` stops at a human task, names it and prints its steps.
Only a person does the work, then picks "I did task N" in /pb-questions (or types `/pb-questions done N`), which ticks its box.
Give it a stop line and Steps and Done when, like any other task.

Everything an agent can do is pb's, never a human task: branch work, config, setup commands, local services, test runners.
`pb plan next --dry-run` names a `[HUMAN]` task before the plan's last task as a problem.

### Main Stays Unbroken

Nothing reaches the main branch until the new work is at feature parity with what main already does: no task merges into main, pushes or promotes to it.
Every task is built and proven on its own stacked branch, and the plan ends with green builds and open pull requests.
External services the work talks to are covered by tests built on their known behaviour (contract tests, recorded responses, fakes), so no task needs the live service.
Nothing is deployed to staging or any other shared environment before the plan's last task, the final human verification, which may run on staging; only what it finds is fixed after it.
Taking main into a feature branch is fine and is no problem.
`pb plan next --dry-run` names a task before the plan's last task that merges into the main branch (its names come from git-config's protected branches) or deploys to staging or production as a problem.

### Base Branch

A plan that builds on a feature branch names it once, on its own line under the plan's title:

```markdown
# Plan: Widgets

Base branch: feature/widgets
```

Write no task for the branch: every unit of the plan opens on it and opens its pull request into it, and the trunk stays the PR base of everything else.
pb creates the branch from the trunk before the first unit, merges the trunk into it when the trunk moves, and opens its pull request into the trunk once every code task is done, writing `Base PR: <url>` under the line.
Each of these pushes waits for the human, who approves it in /pb-questions, which shows what pb pushes and why (create, update or land the base).

### Task Sizing

| Guideline | Rationale |
|-----------|-----------|
| One `/code` session per task | Keeps commits atomic |
| ~5-7 test cases max | More means the task should split |
| Spike tasks are standalone | One question, one answer |
| Verification tasks are first-class | Not an afterthought: each runs the slice's entry point |

### Dependency Patterns

- **Within a TB:** Sequential (top to bottom)
- **Between TBs:** Explicit via `depends_on` TB ids, written in the plan as a `Depends on:` line
- **Verification tasks:** Depend on all prior tasks in the TB

### Depends on Lines

pb builds each unit (a TB heading, or a `#### PR:` group under it) on its own branch.
A unit whose tasks use or extend something an earlier unit of the plan adds gets a `Depends on: <unit>` line between its heading and its first task, naming that earlier unit.
The line names the earlier unit's heading text after `### ` (or after `#### PR: `) exactly, for example `Depends on: TB1: Parse units`.
Without it pb builds the unit on the base without the earlier unit's work: the two pull requests duplicate that work and conflict at merge.
A unit has at most one `Depends on:` line: when it needs two earlier units, name the later one and make that one depend on the other.
Tracer letters (T8a, T8b, T8c) are only names: a slice that builds on an earlier letter still needs the line.
`pb plan next <plan.md> --dry-run` lists the plan's problems.

```markdown
### TB2: Report stage

Depends on: TB1: Parse units

- [ ] **Task 4: ...**
```

### Promotes Lines

A unit whose work merges into main, lands the plan or cuts a release gets a `Promotes: <what>` line under its heading, before its first task (for example `Promotes: main` or `Promotes: release v2`).
pb reads only this line to know a unit promotes: it never guesses it from the words of the unit or its tasks.
A human step in such a unit waits for every other unit of the plan to be done, so nothing unfinished reaches main.
