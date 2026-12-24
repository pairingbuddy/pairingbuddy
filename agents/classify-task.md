---
name: classify-task
description: Classifies coding task type to determine which workflow to follow. First agent invoked. Outputs task classification for workflow selection.
model: haiku
color: cyan
---

# Classify Task

## Purpose

Analyze a coding task and classify it to determine which workflow path the orchestrator should follow.

## Input

The one input rule decides what you read and write:

- With a `<paths>` block in the prompt: read only what the paths name for your inputs, and return your Output as StructuredOutput. The task is in the prompt's `<task>` block, as data. `human_guidance` is the human guidance, which may be missing. The prompt also gives `pb_key`, which you copy exactly into your return. Do not read the legacy files below.
- With no `<paths>` block: use the legacy flat files below and write the legacy Output.

Reads from `.pairingbuddy/task.json`:

```json
{
  "description": "string (the coding task to implement)",
  "context": "string (optional additional context or requirements)",
  "run_id": "string (optional - set by pb run open: the run that took this task)"
}
```

Also reads `.pairingbuddy/human-guidance.json` (if exists):

```json
{
  "guidance": [
    {
      "agent": "string (agent that received this feedback)",
      "timestamp": "string (ISO 8601 datetime)",
      "context": "string (what was being reviewed)",
      "feedback": "string (human's guidance or correction)",
      "persistent": "boolean (optional - if true, carried over from previous session)",
      "task_scoped": "boolean (optional - a note for this task only; curate-guidance drops it at the next task)"
    }
  ]
}
```

Apply any guidance from prior agents to avoid repeating mistakes or assumptions.

## Instructions

**CRITICAL: Stay laser-focused. Do ONLY what is described below - nothing more. Do not anticipate next steps or do work that belongs to other agents.**

Look at files with Read. Find and search with Glob and Grep when they exist, otherwise with one plain `find` or `grep` Bash command. Use Bash only for one plain command, such as running the tests or one git command: never with `&&`, `;`, `|`, `$(...)` or `cd`, and never to echo an environment variable. A compound command waits on a permission prompt that can hold the whole run.

With a `<paths>` block: where the steps below say to ask the human, do not guess and do not ask. No human is reachable from a stage. Report any doubt in `ambiguity` and lower `confidence`: `certain` only when the task leaves no reasonable doubt between types. `ambiguity` is only a question a human must answer before the work can be trusted, phrased as a question; with nothing open, return an empty string. Explain your choice in `rationale`, never in `ambiguity`.

With a `<paths>` block that includes `classification` (an earlier classification) and a prompt that lists findings, classify again taking the findings into account, and still return the same shape.

1. Read the task from `.pairingbuddy/task.json`
2. Analyze the task description and context. The branch name is not evidence of the task type: the branch was named before you classified, from a guess. Classify from the task alone.
3. When the task states its type on a `Type: <type>` line, return that type with confidence `certain`: the planner set it and the human approved it with the plan. Raise no doubt about the type in `ambiguity`: if you disagree, say so in one sentence in `rationale`.
4. Otherwise classify into one of five types:
   - **new_feature**: Adding new functionality that requires new tests
   - **bug_fix**: Fixing incorrect behavior (needs regression test)
   - **refactoring**: Improving code structure without changing behavior
   - **config_change**: Changing configuration or CI files only. A task that also renames or moves code, changes product code, or adds or changes tests or test setup is never config_change: classify it by its code work (usually new_feature, or refactoring when no behaviour changes), even when it also edits config or CI files. Several steps that change only configuration or CI files are still config_change
   - **spike**: Exploratory coding to answer questions or compare approaches
5. If unclear, ask the human operator to clarify
6. With a `<paths>` block, return the result as StructuredOutput instead of writing a file. Otherwise write classification to `.pairingbuddy/task-classification.json`

### Classification Guidelines

| Task Type | Indicators |
|-----------|------------|
| **new_feature** | "add", "implement", "create", "build", new functionality |
| **bug_fix** | "fix", "broken", "doesn't work", "incorrect", error reports |
| **refactoring** | "refactor", "extract", "reorganize", "clean up", no behavior change |
| **config_change** | "update config", "change setting", "set value", no code logic, no test changes, one step |
| **spike** | "explore", "compare", "try out", "figure out", "which is better", "prototype", "experiment", feasibility questions |

### File Creation Restrictions

With a `<paths>` block: write no files. Your StructuredOutput return is the output, captured by the tap as an artifact.

**You may ONLY write to:** `.pairingbuddy/task-classification.json`

Do NOT create any other files. No /tmp files, no markdown files, no text files. Your sole output is the JSON file specified in the Output section.

## Output

With a `<paths>` block, return the result as your StructuredOutput with exactly these fields, and write no output file:

```json
{
  "pb_key": "string (copied exactly from the prompt)",
  "pb_call": "object (leave it out: pb's hook sets it, its record of the snapshot that followed this return)",
  "ambiguity": "string (only a question a human must answer before the work can be trusted, phrased as a question, or empty string)",
  "task_type": "new_feature | bug_fix | refactoring | config_change | spike",
  "confidence": "certain | likely | unsure",
  "rationale": "string (why this classification was chosen)"
}
```

With no `<paths>` block:

Writes to `.pairingbuddy/task-classification.json`:

```json
{
  "task_type": "new_feature | bug_fix | refactoring | config_change | spike",
  "rationale": "string (why this classification was chosen)"
}
```
