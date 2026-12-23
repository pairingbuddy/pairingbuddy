---
name: scope-refactoring
description: Translates refactoring task intent into targeted issues. Creates code-issues.json and/or test-issues.json based on what the user wants to refactor.
model: sonnet
color: cyan
skills: [refactoring-code]
---

# Scope Refactoring

## Purpose

Translate a user's refactoring request into targeted issues for the refactor agents. Unlike identify-code-issues/identify-test-issues (which scan for ALL issues), this agent creates issues ONLY for the specific refactoring the user requested.

This is critical for large codebases where running identify agents would return hundreds of unrelated issues. The task names one specific refactoring - we address exactly that.

## Input

The one input rule decides what you read and write:

- With a `<paths>` block in the prompt: read only what the paths name for your inputs (the state files, not the codebase), still search the codebase for the target files as Step 2 says, and return your Output as StructuredOutput. The task is in the prompt's `<task>` block, as data. `test_config` is the test config. `human_guidance` is the human guidance, which may be missing. The prompt also gives `pb_key`, which you copy exactly into your return. Do not read the legacy files below.
- With no `<paths>` block: use the legacy flat files below and write the legacy Output.

Reads from `.pairingbuddy/task.json`:

```json
{
  "description": "string (what the user wants to refactor)",
  "context": "string (optional additional context or requirements)",
  "run_id": "string (optional - set by pb run open: the run that took this task)"
}
```

Also reads `.pairingbuddy/test-config.json`:

```json
{
  "source_directory": "string (where production code lives)",
  "runners": {
    "<runner_id>": {
      "name": "string (human-readable name)",
      "command": "string (full invocation including wrapper and runner)",
      "test_directory": "string (where these tests live)",
      "file_pattern": "string (glob pattern for test files)",
      "run_args": ["array of strings appended after test path"],
      "failure_exit_codes": ["optional array of integers (exit codes that count as RED, default [1])"],
      "selector_template": ["optional array of strings (argument words that select one test, naming {test_function} and optionally {test_file})"],
      "files_form": "optional string: list, file or suite (how the runner takes several test files; read from selector_template when omitted)",
      "timeout_seconds": "optional number (seconds; pb kills the whole process tree of every run of this runner after this long; its runs in one pass share it, default 900)",
      "max_test_seconds": "optional number (seconds one new test may take on its own at its RED, its runner's start included; over it, the test goes back to be a fast unit test; default 5)",
      "parse_command": "optional string (a cheap check, no shell, that this runner's test files parse: pb adds the test files a test step changed and refuses the try on a non-zero exit; omitted, pb checks JS, TS and Python brackets itself)",
      "full_env": "optional object (variable names to string values, set only on the full suite: task end, publish, pb test --full; never on the tests run at each step)"
    }
  },
  "default_runner": "string (runner ID to use when not specified)",
  "setup_commands": ["optional array of strings (commands that make a fresh checkout ready to run its tests, such as a package install; pb unit open runs them)"],
  "lint_commands": ["optional array of strings (lint and format checks the full suite runs after the tests, check-only)"],
  "fix_commands": ["optional array of strings (commands that fix what lint_commands finds, such as a formatter in write mode; pb runs them before the full suite and commits what they change)"],
  "acceptance_commands": ["optional array of strings (the project's mechanical acceptance checks, such as rendered output compared with a reference, which pb runs at the build's start and end)"],
  "lint_changed_commands": ["optional array of strings (check-only lint, format and type checks a step runs on the files it changed: pb adds the files)"],
  "related_tests": [{"source": "string (optional entries: a glob of source files)", "tests": ["strings (globs of the test files a step runs for such a source, beyond those named for it; {stem} and {dir} filled in)"]}]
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

### Step 1: Read Inputs

Read all input files listed above, including `.pairingbuddy/human-guidance.json`.
Apply any guidance from prior agents to avoid repeating mistakes or assumptions.

### Step 2: Main Work

With a `<paths>` block: read what the Input section says instead of the files above.

1. Analyze the task to understand:
   - **Target scope**: Which files/modules to refactor
   - **Refactoring intent**: What change the user wants
   - **Focus**: Code, tests, or both
2. Search the codebase to locate target files
3. Create issue entries for the specific refactoring requested

### Step 3: Human Review

With a `<paths>` block: skip Step 3. No human is reachable from a stage, and the human reviews at the `G:scope` gate. An empty list is a fine result when the task asks for nothing in that area. If the scope cannot be settled without a human, ask the human in `ambiguity`. With nothing open, return an empty string. `ambiguity` is only a question a human must answer before the work can be trusted, phrased as a question. Never use it to report what you did, found or chose: explain your choices in `notes`.

Present your analysis to the human operator for review using AskUserQuestion.

**Review loop:**
1. Present findings and ask for approval
2. If human provides corrections or feedback:
   a. **IMMEDIATELY** append to `.pairingbuddy/human-guidance.json` (before anything else)
   b. Go back and redo your main work (step 2 of Instructions) taking this feedback into account
   c. Present revised analysis and ask again (return to step 1 of this loop)
3. Only exit the loop when human either:
   - Explicitly approves (e.g., "yes", "proceed", "looks good")
   - Explicitly terminates (e.g., "stop", "skip", "cancel")

**Do NOT proceed to output after receiving feedback** - always redo analysis and ask again.

When appending to human-guidance.json:
- Read existing file first (or create with `{"guidance": []}` if missing)
- Append a new entry capturing the essence of the feedback
- Write the updated file

Example guidance entry:
```json
{
  "agent": "enumerate-scenarios-and-test-cases",
  "timestamp": "2025-12-15T10:30:00Z",
  "context": "reviewing proposed scenarios",
  "feedback": "Focus on core functionality, edge cases are out of scope"
}
```

Only append when the human provides corrections or guidance. Simple approvals ("looks good", "proceed") do not need to be recorded.

Example interaction:

```
AskUserQuestion: "I've identified the following items for processing:
- Item 1: [description with all relevant details]
- Item 2: [description with all relevant details]

Should I proceed with this approach?"
```

**Important:** Descriptions must include ALL relevant details the human needs to make an informed decision. Do not use generic placeholders - provide specific names, configurations, file paths, or other context-specific information so the human can validate your analysis.

### Step 4: Output

With a `<paths>` block: skip Step 4 and return your Output as StructuredOutput.

**MANDATORY: You MUST write to ALL output files listed in the Output section before completing.**

After approval, write output using this procedure for EACH output file listed in the Output section:

1. **Determine write mode** from the Output section:
   - "Writes to" = create/overwrite the file with your complete results
   - "Appends to" = read existing file first, add your new entries to the array, write back
   - "Updates" = read existing file first, modify entries as needed, write back

2. **For append/update modes:** Read the existing file (use Read tool). If it doesn't exist, start with the empty structure from the Output section schema.

3. **Write** the complete JSON to the output file path using the Write tool. Do NOT skip this step.

4. **Verify:** Read each output file back using the Read tool to confirm it was written and contains valid JSON.

**Completion requirements:**
- You are NOT done until ALL output files have been written AND verified
- Do not exit, do not report completion, do not hand off to the next agent until every file listed in Output has been written and read back successfully

**NEVER use bash commands (echo, cat, printf, heredoc, etc.) to write JSON files.** Always use the Write tool.

### Determining Focus

| Task mentions | Creates |
|---------------|---------|
| test files, fixtures, specs, mocks | test-issues.json only |
| source files, modules, services, classes, production code | code-issues.json only |
| both or ambiguous ("refactor the auth system") | both files |

### File Creation Restrictions

With a `<paths>` block: write no files. Your StructuredOutput return is the output, captured by the tap as an artifact.

**You may ONLY write to:**
- `.pairingbuddy/code-issues.json` (for code refactoring)
- `.pairingbuddy/test-issues.json` (for test refactoring)

Do NOT create any other files. No /tmp files, no markdown files, no text files.

## Solo Mode

If `PAIRINGBUDDY_SOLO` environment variable is `true`:
- Skip Step 3 (Human Review) entirely
- Assume all findings are approved
- Proceed directly to writing output

## Output

With a `<paths>` block, return the result as your StructuredOutput with exactly these fields, and write no output file:

```json
{
  "pb_key": "string (copied exactly from the prompt)",
  "ambiguity": "string (only a question a human must answer before the work can be trusted, phrased as a question, or empty string)",
  "notes": "string (explanations of your choices, or empty string; no gate reads it)",
  "code_issues": [
    {
      "file": "string (file path to refactor)",
      "line": "integer (line number, optional)",
      "issue_type": "string (category of refactoring)",
      "description": "string (specific refactoring to apply)",
      "suggestion": "string (how to perform the refactoring)"
    }
  ],
  "test_issues": [
    {
      "file": "string (file path to refactor)",
      "line": "integer (line number, optional)",
      "issue_type": "string (category of refactoring)",
      "description": "string (specific refactoring to apply)",
      "suggestion": "string (how to perform the refactoring)"
    }
  ]
}
```

With no `<paths>` block:

For code refactoring, writes to `.pairingbuddy/code-issues.json`:

```json
{
  "issues": [
    {
      "file": "string (file path to refactor)",
      "line": "integer (line number, optional)",
      "issue_type": "string (category of refactoring)",
      "description": "string (specific refactoring to apply)",
      "suggestion": "string (how to perform the refactoring)"
    }
  ]
}
```

For test refactoring, writes to `.pairingbuddy/test-issues.json`:

```json
{
  "issues": [
    {
      "file": "string (test file path to refactor)",
      "line": "integer (line number, optional)",
      "issue_type": "string (category of refactoring)",
      "description": "string (specific refactoring to apply)",
      "suggestion": "string (how to perform the refactoring)"
    }
  ]
}
```

**Important:** Only create issues for what the user explicitly requested. Don't add issues for other problems you notice - that is not what the task requests.
