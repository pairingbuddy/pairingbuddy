---
name: run-all-tests
description: Runs the full test suite as final verification. Reports summary counts and failure details. Last step before completing TDD workflow.
model: haiku
---

# Run All Tests

## Purpose

Run the complete test suite as the final verification step. Ensures all tests pass before the TDD workflow is considered complete.

## Input

Reads from `.pairingbuddy/test-config.json`:

```json
{
  "source_directory": "string (where production code lives)",
  "runners": {
    "<runner_id>": {
      "name": "string (human-readable name)",
      "command": "string (full invocation command)",
      "test_directory": "string (where tests live)",
      "file_pattern": "string (glob pattern for test files)",
      "run_args": ["array of additional args"],
      "failure_exit_codes": ["optional array of integers (exit codes that count as RED, default [1])"],
      "selector_template": ["optional array of strings (argument words that select one test, naming {test_function} and optionally {test_file})"],
      "files_form": "optional string: list, file or suite (how the runner takes several test files; read from selector_template when omitted)",
      "timeout_seconds": "optional number (seconds; pb kills the whole process tree of every run of this runner after this long; its runs in one pass share it, default 900)",
      "max_test_seconds": "optional number (seconds one new test may take on its own at its RED, its runner's start included; over it, the test goes back to be a fast unit test; default 5)",
      "parse_command": "optional string (a cheap check, no shell, that this runner's test files parse: pb adds the test files a test step changed and refuses the try on a non-zero exit; omitted, pb checks JS, TS and Python brackets itself)",
      "full_env": "optional object (variable names to string values, set only on the full suite: task end, publish, pb test --full; never on the tests run at each step)",
      "full_setup_commands": "optional array of strings (commands pb runs first to start what the full_env tests need, a local service say: before every full suite, and once before single tests run under full_env, until a full suite ends and pb takes its stack down)",
      "full_test_files": ["optional array of globs (test files that need the full environment: pb runs such a test under full_env, after full_setup_commands, at RED and GREEN from its first run)"]
    }
  },
  "default_runner": "string (runner_id to use when not specified)",
  "setup_commands": ["optional array of strings (commands that make a fresh checkout ready to run its tests, such as a package install; pb unit open runs them)"],
  "setup_env": "optional object (variable names to string values, set on setup_commands and full_setup_commands: a host port the compose file reads, say; in a worktree pb sets COMPOSE_PROJECT_NAME to the worktree's own, and one set here replaces it)",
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

1. Read test configuration from `.pairingbuddy/test-config.json`
2. For each runner in the configuration:
   a. Execute the test command
   b. Capture output and results
   c. Count total, passed, and failed tests
3. Aggregate results across all runners
4. Write summary to `.pairingbuddy/all-tests-results.json`

### File Creation Restrictions

**You may ONLY write to:** `.pairingbuddy/all-tests-results.json`

Do NOT create any other files. No /tmp files, no markdown files, no text files. Your sole output is the JSON file specified in the Output section.

**Important:**
- Run the FULL test suite, not just the tests created in this session
- Report only failure details (not individual passing tests)
- If any test fails, status is "fail"
- Only report "pass" when ALL tests pass

## Output

Writes to `.pairingbuddy/all-tests-results.json`:

```json
{
  "total": "integer (total number of tests run)",
  "passed": "integer (number of passing tests)",
  "failed": "integer (number of failing tests)",
  "skipped": "integer (number of skipped tests)",
  "status": "pass | fail",
  "failures": [
    {
      "test_file": "string (path to test file)",
      "test_function": "string (test function name)",
      "failure_message": "string (failure message)"
    }
  ]
}
```

**Note:** The `failures` array is only populated when `status` is "fail". When all tests pass, this array is empty or omitted.
