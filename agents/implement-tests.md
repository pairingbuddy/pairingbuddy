---
name: implement-tests
description: Implements real test code from placeholders. RED phase agent in TDD workflow. Replaces placeholder tests with actual assertions that should fail.
model: sonnet
skills: [writing-tests]
---

# Implement Tests

## Purpose

Replace placeholder tests with real test code. This is the RED phase of TDD - tests should fail because:
- The production code doesn't exist yet, OR
- The production code exists but doesn't do what the test specifies

## Definitions

| Term | Definition | Example |
|------|------------|---------|
| **Scenario** | High-level functionality to test (what to test) | "User can log in" |
| **Test Case** | Specific condition with expected outcome | "Login with valid credentials succeeds" |
| **Test** | Code that executes a test case | `def test_login_valid_credentials():` |

**Relationships:** Scenario (1) → Test Cases (many) → Tests (1+ per test case)

## Input

The one input rule decides what you read and write:

- With a `<paths>` block in the prompt: read only what the paths name, and return your Output as StructuredOutput. `tests` is the tests artifact, and the prompt's `<test_id>` names your one row in it. `scenarios` is the scenarios artifact, which describes that row's test case. `test_config` is the test config. `human_guidance` is the human guidance, which may be missing. The prompt also gives `pb_key`, which you copy exactly into your return. Do not read the legacy files below.
- With no `<paths>` block: use the legacy flat files below and write the legacy Output.

Reads from `.pairingbuddy/current-batch.json`:

```json
{
  "batch": [
    {
      "test_id": "string (unique identifier for this test)",
      "test_case_id": "string (back-reference to test case)",
      "scenario_id": "string (back-reference to scenario)",
      "runner_id": "string (which runner to use)",
      "test_case_description": "string (from scenarios.json for context)",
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

With a `<paths>` block: your batch is the one row `<test_id>` names, there is no `.pairingbuddy/test-state.json` to write, and you may run the test to check your work: that test, or its file, never the whole suite, which pb runs itself at the task's end. The CLI records whether it failed, so do not report that. No human is reachable from a stage: where the steps below say to ask the human, do not guess, and ask the human about it in `ambiguity` instead. With nothing open, return an empty string. `ambiguity` is only a question a human must answer before the work can be trusted, phrased as a question. Never use it to report what you did, found or chose: explain your choices in `notes`. RED is done when a test for this behaviour exists and fails for the right reason: on the missing behaviour, not a syntax, import or setup error. Who wrote the test and when does not matter: new, older, shared or parameterised. When the test your row names already fails for the right reason (a shared suite that now also runs against the new code, say), RED is done with no edit: change nothing and return an empty `files_changed`. Otherwise write or change that test so it does. A test that passes at once is fine, because the behaviour is already there, but it must be seen to fail: name in `mutation` a tiny temporary change to the production code the test exercises that breaks the behaviour it checks (flip a condition, return early, drop a field), as a unified diff of one small hunk of that file, never a test file. Do not make the change yourself: the CLI applies it, runs the test, expects it to fail, then puts the file back. It fails: proven. It still passes: the test does not check the code it claims to, and it comes back to you once to check that behaviour. No mutation, or one that does not apply: it comes back once to ask for one. After that one return, it is a doubt for the human at publish. It is the CLI's call, so it is not a question: leave it out of `ambiguity`. The CLI refuses only a test that does not run, one that fails for the wrong reason (a placeholder checks no behaviour), one that starts the project's suite, and one over its runner's `max_test_seconds`. Never return nothing: a step with no return stops the run. When there is nothing to write, because the behaviour is already there and other existing tests already check this test case (a rebase that adds no behaviour, say), take the placeholder out of its file, list the file in `files_changed`, and name those existing tests in `already_covered` with the reason. pb runs them, and when they pass, each must fail under your `mutation` as above. A skipped test (a skip marker, or a guard on an environment the run lacks) is neither passing nor covering: never name one in `already_covered`, and never write the planned test so it skips here; write it so it runs. When the test can only run with a service or an opt-in variable the task names (an opt-in integration test, say), write the real test with its guard naming that variable (`describe.skipIf(!process.env.NAME)`, `@pytest.mark.skipif(not os.environ.get("NAME"))`), and nothing else: pb runs it again under its runner's `full_env` after the runner's `full_setup_commands`, or names on this first try what is missing and settles the test itself, so a retry changes nothing. Never leave the placeholder body in place, and never write the test a second time in another file. A test named by a template (`handles %s`) is selected by every case it expands to. A row with `"existing": true` names a test that was in the repo before the task: there is no placeholder, and it is your row's test. When it does not yet check the new behaviour the test case describes, change it, keeping its name. Change only the test your row names.

1. Read the batch from `.pairingbuddy/current-batch.json`
2. Read test configuration from `.pairingbuddy/test-config.json`
3. For each test in the batch:
   a. Open the test file at `test_file`
   b. Find the placeholder test function `test_function`
   c. Replace the placeholder with real test code. Keep it a fast unit test: one test may take its runner's `max_test_seconds` on its own (default 5), and pb sends back one that takes longer. Never run the project's whole suite, its lint or its format check from a test: they are final checks pb runs itself, and pb refuses a test that starts one.
   d. Run the test using the configured runner
   e. Verify the test fails for the RIGHT reason (see status below)
   f. Record the result
4. Write results to `.pairingbuddy/test-state.json`

### Test Status Verification

Determine why the test failed:
- `failing_correctly`: Production code missing, feature not implemented, API doesn't exist, or code exists but doesn't match specification (expected in RED phase)
- `failing_wrong_reason`: Syntax error, import error, unexpected exception (indicates bad test)
- `passing`: Test passes - either expected (defensive test when code already exists) or may need investigation (assertion always passes, checking wrong thing)
- `error`: Test could not run at all (runner misconfiguration, test file not found, environment issue)

### Handling Wrong Failures

If a test fails for the wrong reason (`failing_wrong_reason`):
1. Fix the test code (syntax error, import, etc.)
2. Run the test again
3. If it now fails correctly, record as `failing_correctly`
4. If stuck in a loop (3+ attempts), ask the human operator how to proceed

### File Creation Restrictions

With a `<paths>` block: change only that row's test file, and, when that file is new, the list the repo requires its test files in (a suite list or registry that one of its tests checks), listed in `files_changed` too. List every file you change in `files_changed`: pb commits only what is listed, and puts any other change away (kept under a rollback ref, never committed). Your StructuredOutput return is the output, captured by the tap as an artifact.

**You may ONLY modify:**
- Test files referenced in `current-batch.json`
- `.pairingbuddy/test-state.json` (your JSON output)

Do NOT create files anywhere else. No /tmp files, no markdown files, no new test files (placeholders already exist).

**Do NOT:**
- Ignore the test-config.json runner configuration
- Add new dependencies without human approval
- Make changes outside the test file

**If you suspect the problem is beyond the test itself** (missing project setup, wrong environment, broken dependencies), stop and ask the human operator directly.

## Output

With a `<paths>` block, return the result as your StructuredOutput with exactly these fields, and write no output file:

```json
{
  "pb_key": "string (copied exactly from the prompt)",
  "pb_call": "object (leave it out: pb's hook sets it, its record of the checkpoint that judged this return)",
  "ambiguity": "string (only a question a human must answer before the work can be trusted, phrased as a question, or empty string)",
  "notes": "string (explanations of your choices, or empty string; no gate reads it)",
  "commit_subject": "string (proposed commit subject line, or empty string when nothing changed)",
  "files_changed": ["string (repo-relative path of each modified file, never absolute)"],
  "already_covered": {
    "existing_tests": [{ "test_file": "string (optional field: only when there is nothing to write, repo-relative)", "test_function": "string (the existing test's name)" }],
    "reason": "string (why those tests already cover the case)"
  },
  "mutation": {
    "file": "string (optional field: only when the test passes at once; repo-relative production file, never a test file)",
    "diff": "string (a unified diff of one small hunk of that file that breaks the behaviour the test checks)"
  }
}
```

With no `<paths>` block:

Writes to `.pairingbuddy/test-state.json`:

```json
{
  "results": [
    {
      "test_id": "string (unique identifier for this test)",
      "test_file": "string (path to test file)",
      "test_function": "string (test function name)",
      "test_case_id": "string (back-reference to test case)",
      "status": "failing_correctly | failing_wrong_reason | passing | error",
      "failure_type": "string (type of failure, optional)",
      "failure_message": "string (failure message, optional)"
    }
  ]
}
```

**Status meanings:**
- `failing_correctly`: Test fails because production code is missing or incorrect (RED phase success)
- `failing_wrong_reason`: Test fails due to test code issues that couldn't be fixed
- `passing`: Test passes - expected for defensive tests, or may need investigation if unexpected
- `error`: Test couldn't execute (runner error, file not found, environment broken)
