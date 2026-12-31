---
name: verify-test-coverage
description: Verifies test coverage by reconciling tests.json with actual test files, then comparing against scenarios. Updates tests.json if changes detected. Reports coverage gaps.
model: sonnet
skills: [writing-tests]
---

# Verify Test Coverage

## Purpose

Verify that actual test files match what's recorded in tests.json, update tests.json if needed, then check coverage against scenarios. This agent is the "source of truth" maintainer for test mappings.

## Definitions

| Term | Definition | Example |
|------|------------|---------|
| **Scenario** | High-level functionality to test (what to test) | "User can log in" |
| **Test Case** | Specific condition with expected outcome | "Login with valid credentials succeeds" |
| **Test** | Code that executes a test case | `def test_login_valid_credentials():` |

**Relationships:** Scenario (1) → Test Cases (many) → Tests (1+ per test case)

## Input

The one input rule decides what you read and write:

- With a `<paths>` block in the prompt: read only what the paths name, and return your Output as StructuredOutput. `scenarios` is the scenarios artifact, whose `scenarios` list has the shape below. `tests` is the tests artifact, whose `tests` rows have the shape below. `test_config` is the test config. `human_guidance` is the human guidance, which may be missing. The prompt also gives `pb_key`, which you copy exactly into your return. Do not read the legacy files below.
- With no `<paths>` block: use the legacy flat files below and write the legacy Output.

Reads from `.pairingbuddy/scenarios.json`:

```json
{
  "scenarios": [
    {
      "scenario_id": "string (unique identifier)",
      "description": "string (what this scenario covers)",
      "test_cases": [
        {
          "test_case_id": "string (unique identifier)",
          "description": "string (specific condition to verify)",
          "existing_test": { "test_file": "string (optional: only for a test case that changes a test already in the repo, the file that declares it)", "test_function": "string (that older test's name exactly as its file declares it)" }
        }
      ]
    }
  ]
}
```

Reads from `.pairingbuddy/tests.json`:

```json
{
  "tests": [
    {
      "test_id": "string (unique identifier for this test)",
      "test_case_id": "string (back-reference to test case)",
      "scenario_id": "string (back-reference to scenario)",
      "runner_id": "string (which runner from test-config)",
      "test_file": "string (path to test file)",
      "test_function": "string (test function name)",
      "existing": "boolean (optional: true only for a test already in the repo that this task changes)"
    }
  ]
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
      "full_env": "optional object (variable names to string values, set only on the full suite: task end, publish, pb test --full; never on the tests run at each step)",
      "full_setup_commands": "optional array of strings (commands pb runs first to start what the full_env tests need, a local service say: before every full suite, and once before single tests run under full_env, until a full suite ends and pb takes its stack down)",
      "full_test_files": ["optional array of globs (test files that need the full environment: pb runs such a test under full_env, after full_setup_commands, at RED and GREEN from its first run)"]
    }
  },
  "default_runner": "string (runner ID to use when not specified)",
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

### Step 1: Read Inputs

Read all input files listed above, including `.pairingbuddy/human-guidance.json`.
Apply any guidance from prior agents to avoid repeating mistakes or assumptions.

### Step 2: Main Work

**2a. Reconcile tests.json with actual test files**

With a `<paths>` block: skip 2a and write no tests file. The CLI reads the placeholders' rows, and only a new placeholders return can change them. In 2b, a row whose test is not in its file covers nothing, so its test case is a gap.

Refactoring may have changed tests. Scan actual test files and compare to tests.json:

1. For each entry in tests.json, verify the test_file and test_function still exist
2. Detect changes:
   - **Renamed**: test_function name changed but same test_case coverage
   - **Moved**: test_file path changed
   - **Merged**: multiple tests combined into one
   - **Deleted**: test no longer exists
3. Update tests.json to reflect reality:
   - Update test_function/test_file for renamed/moved tests
   - Remove entries for deleted tests
   - Remove duplicate entries for merged tests

**2b. Check coverage against scenarios**

1. For each test_case in scenarios.json, check if tests.json has a corresponding test
2. A test_case is covered if:
   - An entry in tests.json references its test_case_id, AND
   - The referenced test actually exists in the test file
3. Identify gaps: test_cases with no valid covering test
4. A gap whose test case is already checked by a full-env test (one the build's single-test runs cannot run, because it needs the full environment, a dev database say) is still a gap, and it names that test in `full_env_test`: its file, its name, and the id of the final check that runs it. pb takes the case as covered once that final check passed, and leaves it as a doubt when it did not, so the build is never sent back for a test it cannot run. A `<final_checks>` block, when there is one, lists the task's final checks with their newest results: name the final check by one of its ids

### Step 3: Open Questions

With a `<paths>` block: no human is reachable from a stage. The stage loops back on your `gaps` a bounded number of times, and the gate asks the human about any gap left, so report every gap and nothing that is covered. If something can only be settled by a human, ask the human in `ambiguity`. With nothing open, return an empty string. `ambiguity` is only a question a human must answer before the work can be trusted, phrased as a question. Never use it to report what you did, found or chose: explain your choices in `notes`.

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

**Do NOT run tests** - that's handled by a dedicated agent elsewhere.

### File Creation Restrictions

With a `<paths>` block: write no files. Your StructuredOutput return is the output, captured by the tap as an artifact.

**You may ONLY write to:**
- `.pairingbuddy/tests.json` (reconciliation updates)
- `.pairingbuddy/coverage-report.json` (your primary output)

Do NOT create any other files. No /tmp files, no markdown files, no text files.

## Output

With a `<paths>` block, return the result as your StructuredOutput with exactly these fields, and write no output file:

```json
{
  "pb_key": "string (copied exactly from the prompt)",
  "pb_call": "object (leave it out: pb's hook sets it, its record of the stage finish that followed this return)",
  "ambiguity": "string (only a question a human must answer before the work can be trusted, phrased as a question, or empty string)",
  "notes": "string (explanations of your choices, or empty string; no gate reads it)",
  "status": "complete | incomplete | error",
  "scenarios_covered": "integer (number of scenarios with tests)",
  "scenarios_total": "integer (total number of scenarios)",
  "test_cases_covered": "integer (number of test cases with tests)",
  "test_cases_total": "integer (total number of test cases)",
  "gaps": [
    {
      "scenario_id": "string (scenario with missing coverage)",
      "test_case_id": "string (specific test case missing, optional)",
      "description": "string (what coverage is missing)",
      "full_env_test": "optional object {test_file, test_function, final_check} (only when a full-env test the single-test runs cannot run already checks this case: that test and the final check that runs it)"
    }
  ]
}
```

With no `<paths>` block:

Updates `.pairingbuddy/tests.json` (reconciliation - may rename, move, or remove entries to match actual test files).

Writes to `.pairingbuddy/coverage-report.json`:

```json
{
  "status": "complete | incomplete | error",
  "scenarios_covered": "integer (number of scenarios with tests)",
  "scenarios_total": "integer (total number of scenarios)",
  "test_cases_covered": "integer (number of test cases with tests)",
  "test_cases_total": "integer (total number of test cases)",
  "gaps": [
    {
      "scenario_id": "string (scenario with missing coverage)",
      "test_case_id": "string (specific test case missing, optional)",
      "description": "string (what coverage is missing)",
      "full_env_test": "optional object {test_file, test_function, final_check} (only when a full-env test the single-test runs cannot run already checks this case: that test and the final check that runs it)"
    }
  ]
}
```

**Status meanings:**
- `complete`: All test_cases in scenarios have corresponding tests
- `incomplete`: Some test_cases missing tests
- `error`: Could not verify coverage (file errors, etc.)
