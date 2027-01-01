---
name: coding
description: Orchestrates TDD workflow by invoking specialized agents. Manages state via JSON files in .pairingbuddy/. Use for building features, fixing bugs, or any coding task requiring tests.
---

# Coding Orchestrator

Orchestrates the TDD workflow by invoking specialized agents via the Task tool. Each agent reads input JSON, performs one operation, writes output JSON.

## Tools in the Main Context

Look at files with Read. Find and search with Glob and Grep when they exist, otherwise with one plain `find` or `grep` Bash command. Use Bash only for one plain command, such as running the tests or one git command: never with `&&`, `;`, `|`, `$(...)` or `cd`, and never to echo an environment variable. A compound command waits on a permission prompt that can hold the whole run. This holds all through the task, from the first check to the end of the run, and in every skill this one runs:

- To see whether `.pairingbuddy/test-config.json` or another state file exists, and what it holds, Read it. Read the project's files the same way, from the project root where the session started.
- A schema named in State File Mappings is at `<root>/contracts/schemas/<schema>`, with `<root>` the plugin root that An Open Run Comes First defines: Read it there, never find it with Bash.
- Whether a human can answer is in your session context: SessionStart adds a `<pairingbuddy-no-human>` block under the auto policy or `claude -p`. Never print an environment variable to learn it.
- Start a stage with the Workflow tool, by the name and args `pb status --action` gives. Do not load it with the Skill tool first: that adds a step and changes nothing.

## An Open Run Comes First

Before anything else, run `pb status --action`. `<root>` is the plugin root the command passed. With none, it is two levels above this skill's base directory. `pb` here and below means `node <root>/cli/pb.mjs`. Run each pb call as its own Bash command, exactly `node <root>/cli/pb.mjs` and its words, from the project root where the session started. Put nothing around it: no `cd`, no `2>&1`, no `echo` of the exit code, no `;`, `&&` or pipe, since pb prints its result as JSON and Bash already reports the exit code. The gate lets that bare form through without a permission prompt: during a run for every verb but `pb publish` and `pb pr refresh`, and before one for `pb status`, `pb unit open`, `pb unit status`, `pb unit rebase`, `pb unit merge`, `pb run open`, `pb plan next`, `pb question settle` and `pb guidance record`. A prompt nobody sees holds the whole run.

- If its `run` is `null` (its `action` says `no run here`), no run is open: go on to the workflow. When it also lists `dirty` files, the tree is not clean and `pb unit open` would refuse: show the human those files and stop, before any question (guidance included), so they are not asked and then stopped.
- If it prints a status, a run is open. Do not clean state or classify, do not curate guidance, and do not start the new task. Cleanup would delete what the run still needs. Finish that run first: follow `pb status --action` as Plan Loop step 1 says (a stranded stage: `pb stage fail`, which puts away what the stopped stage left uncommitted, then restart it at `nextAttempt`). For a plan, then go on with the Plan Loop. Otherwise report the finished run and the new task you did not start.
- If it refuses any other way, a run is there and cannot be read. Report the refusal and stop.

Solo takes the same check. For a plan it continues an open run through the Plan Loop, as it does outside Solo. A non-plan Solo task never opens a run, so a run left open stops it here: report the status's `action` and stop.

## CRITICAL: Follow the Workflow Exactly

**You MUST follow the workflow pseudocode exactly as specified.** Do not skip steps, reorder agents, or deviate from the sequence. The workflow exists because each agent depends on the output of prior agents.

If you think a step doesn't apply, you are probably wrong. The workflow handles edge cases. Follow it.

## State File Mappings

State files live in `.pairingbuddy/` at the git root of the target project.

| Variable | File | Schema |
|----------|------|--------|
| task | .pairingbuddy/task.json | task.schema.json |
| task_classification | .pairingbuddy/task-classification.json | task-classification.schema.json |
| test_config | .pairingbuddy/test-config.json | test-config.schema.json |
| human_guidance | .pairingbuddy/human-guidance.json | human-guidance.schema.json |
| scenarios | .pairingbuddy/scenarios.json | scenarios.schema.json |
| tests | .pairingbuddy/tests.json | tests.schema.json |
| current_batch | .pairingbuddy/current-batch.json | current-batch.schema.json |
| test_state | .pairingbuddy/test-state.json | test-state.schema.json |
| code_state | .pairingbuddy/code-state.json | code-state.schema.json |
| test_issues | .pairingbuddy/test-issues.json | issues.schema.json |
| code_issues | .pairingbuddy/code-issues.json | issues.schema.json |
| files_changed | .pairingbuddy/files-changed.json | files-changed.schema.json |
| coverage_report | .pairingbuddy/coverage-report.json | coverage-report.schema.json |
| all_tests_results | .pairingbuddy/all-tests-results.json | all-tests-results.schema.json |
| commit_result | .pairingbuddy/commit-result.json | commit-result.schema.json |
| spike_config | .pairingbuddy/spike-config.json | spike-config.schema.json |
| spike_questions | .pairingbuddy/spike-questions.json | spike-questions.schema.json |
| spike_findings | .pairingbuddy/spike-findings.json | spike-findings.schema.json |
| spike_summary | .pairingbuddy/spike-summary.json | spike-summary.schema.json |
| current_unit | .pairingbuddy/current-unit.json | current-unit.schema.json |
| doc_config | .pairingbuddy/doc-config.json | doc-config.schema.json |
| docs_updated | .pairingbuddy/docs-updated.json | docs-updated.schema.json |

## How to Execute This Workflow

The Workflow section below contains Python pseudocode - a specification, not executable code. This section explains how to interpret and execute it.

### Reading the Pseudocode

- **Function calls** map to agent invocations
- **Variable names** map to JSON file paths (see State File Mappings)
- **Underscores** in function names become **hyphens** in agent names
  - `enumerate_scenarios_and_test_cases()` → agent `enumerate-scenarios-and-test-cases`

### Agent Invocation

Each function call translates to a Task tool invocation:

```
Task tool:
  subagent_type: pairingbuddy:<agent-name>
```

Agents are self-contained - they know what to read (Input section), what to do (Instructions), and what to write (Output section). No prompt needed.

### Control Flow

Interpret control flow statements as orchestration logic:

- `for test in tests:` → Read tests.json, iterate over each test entry
- `test_issues = identify_test_issues(...)` then `if test_issues:` → Invoke agent, then check if test-issues.json contains items
- `while condition:` → Loop until condition is false

### Orchestrator Functions

Functions prefixed with `_` are **orchestrator logic**, not agent calls. The orchestrator implements these directly:

| Function | Behavior |
|----------|----------|
| `_cleanup_state_files()` | **MANDATORY.** Delete ALL `.pairingbuddy/*.json` files EXCEPT: `test-config.json`, `doc-config.json`, `git-config.json`, `human-guidance.json`. These four files persist across tasks, and the `.pairingbuddy/reports/` folder is kept too (the cleanup deletes only `*.json`), with `reports/runs/`, where pb keeps each ended run for the report of its whole task. All other state files (task.json, task-classification.json, scenarios.json, tests.json, spike-*.json, etc.) MUST be deleted to start fresh. This prevents stale state from previous tasks from affecting the current task. |
| `_filter_pending(tests)` | Filter tests.json to return only tests not yet processed in this session |
| `_filter_pending(spike_questions)` | Filter spike-questions.json units to return only units with status "pending" |
| `_mark_unit_answered(spike_questions, unit_id)` | Update unit status to "answered" in spike-questions.json |
| `_ask_human(question)` | **Interactive mode:** Present question to human, return true/false based on response. **Auto policy** (auto permission mode, `claude -p`): return `true` and ask nothing, as in Solo; a doubt goes to `pb question add`. **Solo mode** (`PAIRINGBUDDY_SOLO=true`): Return `true` for all checkpoints (auto-yes), except that auto-yes never covers a `[HUMAN]` task (see Solo Mode). Exception: if the orchestrator has tracked N consecutive retry failures on the current task (where N = `PAIRINGBUDDY_SOLO_MAX_RETRIES` env var, default 5), return `false` to trigger a stop. |
| `_stop(message)` | Stop workflow execution and report message to human. A stop pb names is the human's: report it and wait. Never try to fix pb yourself or start an agent to fix it, even when the stop looks like a pb bug: say so in the report, and the human takes it from there. In Solo mode, also write the stop reason to `.pairingbuddy/SOLO_BUDDY_REPORT.md` (see Solo Mode section below). |
| `_detect_plan_file(task)` | Check if the task names a plan: a plan id from `pb plan list`, or a plan MD file path. Returns true if a plan is named, or when the task says to run "the plan" (then `pb plan next` with no plan picks the open unit's or the only one, and refuses listing them when there are several). |
| `_is_solo()` | True when the `PAIRINGBUDDY_SOLO` env var is `true`. |
| `_stop_if_run_open()` | The check in An Open Run Comes First. |
| `_stop_if_unit_open()` | If `.pairingbuddy/run/unit.json` exists, stop and tell the human the open unit's branch (read from unit.json) and that the old path cannot run inside a unit. They can finish the unit's work on the new path, or leave it by running `pb human abandon` (human-only: they type `!cd <project root> && node <root>/cli/pb.mjs human abandon`, which removes the unit and task state and keeps every commit). |
| `_write_task(task)` | Write the new task to `.pairingbuddy/task.json`. It waits for cleanup: curation reads the just-completed task from that file, and cleanup deletes it. |
| `_curating_guidance(task)` | Runs the curating-guidance skill in the main context, before cleanup, outside Solo and in every plan task (plan tasks included, Solo's too). Solo's non-plan tasks use the `curate_guidance` agent. With no human it carries guidance over silently. |
| `_setting_up_spike(task)` | Runs the setting-up-spike skill in the main context. It runs inside `_run_new_path(task)`, after G:type, for a spike. |
| `_run_plan_loop(plan_path)` | Runs a plan, in Solo too, one task at a time, on the new path. See Plan Loop. |
| `_run_new_path(task)` | Runs a migrated type through its workflow stages. See Migrated-Types Router. |
| `_update_solo_report(event, details)` | **Solo mode only.** Create or append to `.pairingbuddy/SOLO_BUDDY_REPORT.md`. Called with event `"start"` (creates file if absent; on resume, **reconciles** existing entries against the current plan — drops entries for removed tasks, reorders to match plan, then appends session separator), `"task_complete"` (appends task entry), or `"stopped"` (appends stop entry, updates header). See Solo Mode section for report template. No-op in interactive mode. |

These functions handle coordination, human interaction, and control flow that doesn't belong in agents.

## Workflow

**Prerequisites:** Before starting, ensure `.pairingbuddy/test-config.json` exists. See "Bootstrap test-config.json" in Orchestrator Behavior.

```python
# A run already open ends the task here, before anything touches state
_stop_if_run_open()

# Plan execution mode: iterate through tasks from a plan MD file
if _detect_plan_file(task):
    plan_path = task.plan_file
    # A plan runs on the new path, one task at a time, in Solo too (see Plan Loop)
    _run_plan_loop(plan_path)
    _stop("Plan loop stopped.")

# Normal (non-plan) execution continues below

# Curate guidance from previous session (always runs - handles review and bootstrap, and with no human
# it carries over silently and asks nothing)
if _is_solo():
    human_guidance = curate_guidance(human_guidance, task)  # Solo's non-plan tasks keep the agent; plan tasks use the skill in the Plan Loop
else:
    _curating_guidance(task)  # the curating-guidance skill, in the main context

# Clean up stale state files from previous task (MANDATORY - do not skip)
_cleanup_state_files()

_write_task(task)

# Outside Solo, intake classifies inside the run. The main session does not classify.
if not _is_solo():
    _run_new_path(task)
    _stop("Task complete.")

# Solo's non-plan tasks only: classify here and take the old branches
task_classification = classify_task(task)
task_type = task_classification.task_type  # "new_feature" | "bug_fix" | "refactoring" | "config_change" | "spike"

# The old path cannot run inside an open unit
_stop_if_unit_open()

# Old path: Solo only
if task_type == "new_feature":
    # Plan tasks and Solo only
    # Full TDD workflow with coverage verification loop
    scenarios = enumerate_scenarios_and_test_cases(task, test_config)
    gaps = None  # No gaps on first pass

    while True:
        tests = create_test_placeholders(scenarios, test_config, gaps)  # idempotent; gaps optional

        # RED-GREEN-REFACTOR for pending tests
        for test in _filter_pending(tests):
            current_batch = [test]
            test_state = implement_tests(current_batch, test_config)
            code_state = implement_code(test_state, test_config)

            test_issues = identify_test_issues(tests, test_config)
            if test_issues:
                refactor_tests(test_issues, test_config)

            code_issues = identify_code_issues(code_state, test_config)
            if code_issues:
                refactor_code(code_issues, test_config)

        # Verify coverage (reconciles tests.json, checks against scenarios)
        coverage = verify_test_coverage(scenarios, tests, test_config)

        if coverage.status == "complete":
            break

        # Human checkpoint: coverage gaps found
        if not _ask_human("Coverage gaps found. Implement missing tests?"):
            break

        gaps = coverage.gaps  # Pass gaps to next iteration

elif task_type == "bug_fix":
    # Plan tasks and Solo only
    # Bug fix: add regression test first, then fix
    # Fixed twice: the reported case and its family, every other place the same mechanism can fail
    scenarios = enumerate_scenarios_and_test_cases(task, test_config)  # describes the bug and its family
    tests = create_test_placeholders(scenarios, test_config)

    for test in tests:
        current_batch = [test]
        test_state = implement_tests(current_batch, test_config)  # test should fail (reproduces bug)
        code_state = implement_code(test_state, test_config)      # fix makes it pass

elif task_type == "refactoring":
    # Plan tasks and Solo only
    # Refactoring: work on existing code/tests per task intent
    # First verify all tests pass before refactoring
    all_tests_results = run_all_tests(test_config)
    if all_tests_results.status != "pass":
        _stop("Cannot refactor: tests must pass first")

    # scope_refactoring creates issues directly from task intent
    # (skip identify agents - for large codebases they'd report ALL issues,
    # but we only want to address the specific refactoring the user requested)
    code_issues, test_issues = scope_refactoring(task, test_config)

    if code_issues:
        refactor_code(code_issues, test_config)

    if test_issues:
        refactor_tests(test_issues, test_config)

    # Verify tests still pass after refactoring
    all_tests_results = run_all_tests(test_config)
    if all_tests_results.status != "pass":
        _stop("Refactoring broke tests")

elif task_type == "config_change":
    # Plan tasks and Solo only
    # Config change: just make the change and verify tests still pass
    # No agents needed - orchestrator makes the change directly
    pass

elif task_type == "spike":
    # Plan tasks and Solo only
    # Spike: exploratory coding without TDD
    spike_config, spike_questions = setup_spike(task)

    # Initialize findings file
    spike_findings = {"findings": []}

    # Explore each unit
    for unit in _filter_pending(spike_questions):
        current_unit = unit
        spike_findings = explore_spike_unit(spike_config, spike_questions, current_unit, spike_findings)

        # Update unit status to answered
        _mark_unit_answered(spike_questions, unit.id)

        # Human checkpoint after each unit
        if not _ask_human(f"Unit '{unit.name}' explored. Continue to next unit?"):
            break  # Human can stop early or redirect

    # Document all findings and persist (mandatory, human checkpoint)
    spike_summary = document_spike(spike_config, spike_findings)

    _stop("Spike complete.")

# Final verification (all task types except spike)
all_tests_results = run_all_tests(test_config)
if all_tests_results.status != "pass":
    _stop("Final verification failed - tests not passing")

# Update documentation (human checkpoint)
docs_updated = update_documentation(files_changed, task, doc_config)

# Commit changes (human checkpoint)
if _ask_human("All tests pass. Commit changes?"):
    commit_result = commit_changes(files_changed)
```

### Task Type Definitions

| Task Type | Description | Example |
|-----------|-------------|---------|
| **new_feature** | Adding new functionality that requires new tests | "Add user authentication" |
| **bug_fix** | Fixing incorrect behavior, twice: a regression test for the reported case, and one for each other place the same mechanism can fail (its family) | "Fix login failing for users with spaces in email" |
| **refactoring** | Improving code structure, no behavior change | "Extract payment logic into separate module" |
| **config_change** | Changing configuration or CI files only | "Update API timeout to 30s" |
| **spike** | Exploratory coding to answer questions, compare approaches, or evaluate technologies. No tests, throwaway code. | "Compare Redis vs Postgres for session storage" |

### Migrated-Types Router

Outside Solo, every non-plan task runs through workflow stages instead of the branches above. Plans, in Solo too, run through the Plan Loop below, which opens runs too. Only a non-plan Solo task stays on those branches and never opens a run, so it has no run state.

`_run_new_path(task)`:

1. A non-plan `/code` task is a unit of one task, so the unit opens first. If an open unit has no task records and its branch is checked out, it is the one just opened: go on to step 2 and do not run `pb unit open` again. Otherwise run `pb unit open --type <type> --slug <slug>`, with the branch type you guess from the task (`chore` for a config change, `feat` for a new feature, `fix` for a bug fix, `refactor` for refactoring, `spike` for a spike) and a short kebab-case slug from the task. The type only names the branch: intake decides the run's type. The CLI validates both.
   - There is no confirmation: a plain call opens the template branch, and `pb unit open` takes no `--yes`.
   - When it refuses with a command for the human to type, with a leading `!`, stop and show the human that command. Only the human types it. Resume at step 2 once they have.
2. Run `pb run open --kind code`. It stores the task from `.pairingbuddy/task.json`, stamps that file with the run (`run_id`) and opens with no type. A task.json that already carries a `run_id` is another run's: pb refuses it, so clean the state files and write the new task first. When the unit's next step is one pb named (the Mend of a base merge's conflicts), pb takes the task from the unit's record and never reads task.json, so write none for it. task.json goes with a unit pb parks and comes back with it. Never rewrite task.json to change an open run's task: a code run that opened on the wrong task takes the unit's named step with `pb run retask` while only intake and G:type judged the old text (pb sets them aside and starts again at intake). Once the run did more (a later stage, a commit of its own), pb refuses and names `pb run end`, which ends the run with no task record: its commits stay on the branch and join the unit, and the next `pb run open --kind code` opens on the right task. Inside a mend run, resolve the markers keeping both sides' intent: never resolve by taking one whole side (no `git checkout --ours` or `--theirs` of a whole file, no merge made again with `-s ours`), and a file the unit did not change takes the base's version; pb refuses to record, tick or publish a merge that dropped the base's work. Then run `pb unit status`: pb commits the resolution itself and records it, so neither the session nor an agent makes that commit. The first stage is intake (the classify-task agent), and the first gate is G:type. When the task states its type on a `Type:` line (every plan task does), that is the type: G:type passes with no human under any policy, and no question on the type is asked. Without one, under auto G:type passes when the classifier reports certain, or likely with no question; otherwise it asks the human. If it refuses, stop and report the refusal. Do not make the change another way.
3. Run `pb status --action`. Its `action` is the one next step. A gate can fall between two stages, so follow `action`, not `next`, which names a stage even while a gate stands before it. When it says to start a stage, start that workflow by name with the Workflow tool, wait for it, and run `pb status --action` again.
   - Under the auto policy nothing waits on the human while work can move. A stop, a crash, a refusal or a gate comes with its route: `pb stage fail` to clear it and run the stage again, or `pb unit park` to set the unit aside and go on with the next one. Take it. The Stop hook does not let the turn end, and AskUserQuestion is denied, until `pb status --action` says nothing can go on, and then it names the human's queue (/pb-questions).
   - When `action` says to ask the human with AskUserQuestion, as it does when the test settings changed mid-run, ask exactly the question it gives, then run `pb status --action` again. The hooks record the human's answer, never yours. Show the `!` line it names only if the question could not be asked or the run still waits after it.
   - When the human declines the Workflow permission prompt, or the Workflow call is rejected or errors before a run starts, run `pb stage release` at once (a hook already does this for a failed or denied call): it frees the start and keeps the attempt. Then follow `pb status --action`, which names the start again; under the auto policy start it again yourself, and ask the human only when they declined the prompt themselves. Never sleep to wait out a start lease.
4. When it says a gate is due, run `pb gate eval`. On `auto-pass`, go back to step 3: under the auto policy with a unit open, a gate inside the unit sets its decisions aside on the unit's questions and passes, so the run goes on. On `needs-human`, run `pb status --action` and do what it says: under the auto policy it sets the unit aside (`pb unit park`) whenever other work can go on, and only when nothing else can go on does it say to ask the human with AskUserQuestion, passing its `question` exactly as `pb gate eval` gave it: the header, question and options unchanged, since the tap records the answer only for those words. Then run `pb status --action`. Only if the gate still waits (the human dismissed the box, so nothing was recorded) tell the human `humanCommand` (the choice to pick in /pb-questions) and stop: only the human runs a `pb human` command.
   - After the human answers stop, the run stays stopped: report it and go no further. If they later say they want to go on, run `pb gate eval`: it gives a question that asks whether to go on, which you ask the same way. Only their Go on lifts the stop.
   - After G:type, when `pb status --action` says the task is a spike whose setup is not recorded, run the setting-up-spike skill in the main context, then `pb spike setup`, then run `pb status --action` again.
5. When it says every stage and gate is done, run `pb task end`. When it refuses because a config change needs the human's OK (no `config_globs`), run `pb status --action` and ask the question it gives, as in step 3, then run `pb task end` again. When it says the run was sent back to a stage (HEAD changed after the full suite ran), run `pb status --action`, start the stage it names, as in step 3, then run `pb task end` again: no human is needed. When it says the tree is dirty and the full suite ran on these changes, commit exactly the files it lists, then run `pb task end` again. If its output has `closed`, report its `reason` and stop: a spike has no publish stage, so do not run `pb run open --kind publish`. Otherwise run `pb run open --kind publish`; if its output has `closed`, the unit has no commits of its own and closed with nothing to publish: report its `reason` and stop. If either refuses, stop and report the refusal: do not work around it, and do not open the publish run by other means.
6. Follow `pb status --action` through pr-draft and `G:publish` as for the code stages: start the stage it names, run `pb gate eval` when it says a gate is due. On `needs-human`, ask the human as in step 4, and tell them `humanCommand` and stop only if the gate still waits. If the human answers keep local, report that and stop. If a kept-local unit is left behind, `pb status --action` names `pb publish` to finish closing it: run it and report its `reason`.
7. When G:publish is approved, `pb status --action` names `pb publish`. Under the auto policy `pb gate eval` approves it itself, but only when every code task recorded its safety-net review (a spike has none) and the PR lint passes. An `auto-pass` at G:publish is that approval: run `pb publish` then, and do not hold it back for findings or ask the human first, since the gate has already weighed them and the PR opens as a draft. What pb decided never holds a unit under auto: its draft lists them, and the human's one approval at the end ("Mark all ready" in /pb-questions) marks every draft ready, parents first. When `pb gate eval` returns `skip`, the unit has nothing to publish: run `pb publish` too. Run it and report `url`, `warnings`, `posted` and `pendingComment` from its output. Say a comment was posted only when `posted` is there, and in its words (`Posted as you: …`); never before. `pb publish` is the only route to a push or a PR: never run `git push` or `gh pr create` yourself. When `pb publish` refuses, each reason names its way through pb (a send-back to the stage that writes the pull request, which runs the full suite on HEAD, a `pb test --full` the human types in the publish run, a `pb config propose` the human applies, a new task): take the ones that are yours, show the human the ones that are theirs, and stop when none is left. A send-back is yours: run `pb status --action`, start the stage it names, then follow it to `pb publish` again, with no human. Never hand the human a `git push` or `gh pr create` to publish the unit by hand: a refusal pb cannot clear is a pb bug to report, not a reason to go around it.
8. If `pb publish` returns `skip`, `local` or `kept-local`, nothing was pushed: report the `reason` and stop.
9. After review: once review fixes for an open pull request have landed and been pushed, run `pb pr refresh` on its branch, with no run open, so the title and body describe the whole diff again (a stale body becomes a stale commit on main). It reads the PR, opens a refresh run and refuses if the PR head is not HEAD. Follow `pb status --action` through pr-draft and `G:publish` as in step 6; on a refresh `G:publish` always asks the human. Once approved, `pb status --action` names `pb pr refresh` again: run it and report `url`, `warnings`, `posted` and `pendingComment`. It edits the title and body, posts new coordination text as a comment, pushes nothing and leaves the draft state alone. Never run `gh pr edit` yourself.
10. A published branch that needs a fix (its CI failed, a reviewer asked): check out the branch, with no unit open, and run `pb unit fix`. It opens a unit for the same pull request, whose work is only the new commits (`pb unit status` adopts any already made). Run the fix as a task, end it, and publish as above: `pb publish` scans and pushes to that pull request and opens no new one. Never `git push` it yourself.

A plan task the human says to hold or not build: tell them to type `/pb-questions skip <task number> <reason>`, and `pb plan next` passes over it. A question about the plan with no unit open still goes in with `pb question add`.

A later instruction from the human beats an approval given before it, as long as it has not taken effect. When they say a unit approved to publish but not published yet (open or parked) must change first, run `pb unit rework <unit> '<what to change>'`, with `--onto <other unit>` when it is to be reworked on top of that unit's work: pb withdraws its G:publish approval, restacks it first with `--onto`, adds the rework task, and `pb status --action` then routes to the rework, never to publish. To keep a unit parked whatever its next step until the human says go on, park it with `pb unit park --hold '<why>'`, or hold a unit already parked with `pb unit park <unit> --hold '<why>'`: `pb unit park` alone holds nothing, a held unit whose base moves past the tip its hold was set on is taken up once to take the base in and try again, and a unit whose approval stands is taken up and published at the next task boundary. A gate answer of the open run they take back before its next stage starts is `pb gate withdraw <gate> '<why>'`. When they say a parked unit is no longer wanted, run `pb unit drop <unit> '<why>'`: pb retires it to `.pairingbuddy/retired/`, kept for the report, and its branch and commits stay; it refuses for the open unit while a run is open in it and for a unit whose pull request is open and not a draft. A parked unit whose plan no longer holds its unit is never taken up: under the auto policy `pb status --action` says to retire it with `pb unit drop`, so run it as it says.

Never ask the human a question that pb's next action or defaults already answer, such as where a unit branches from; under the auto policy, follow pb's next action. Under the auto policy ask the human nothing of your own: hand a doubt to pb with `pb question add --recommend '<what you would do>' --text '<the question, with no single quote>'`; pb decides it at once and you go on, as the Plan Loop says. Every question you put to the human, filed or asked, starts with one plain line saying what is being decided and why it matters, before any detail: never assume they know pb's ids or terms such as `edge-1` or a test row.

While a run or unit is open, `.pairingbuddy/test-config.json` and `.pairingbuddy/git-config.json` are pinned, so the gate denies your edit of either. To change one, propose it: `pb config propose <test-config.json|git-config.json> <key> '<value>' --reason '<why, with no single quote>'`, with a dotted key such as `pr.title_template`. Use single quotes, never double: only the single-quoted form runs without a prompt, and a template's `{braces}` stay as typed. A value or reason with a single quote in it, or a structured value such as git-config.json's `generated` list, goes in a file instead, since the gate refuses it inline: write it with the Write tool under `.pairingbuddy/run/input/` (for example `.pairingbuddy/run/input/generated.json` holding the JSON as it should land) and pass `--value-file <path>` in place of the value, or `--reason-file <path>` in place of `--reason '<why>'`; that form runs without a prompt too. pb checks the value and applies it at once, known to the run and unit so no stage or publish reads it as changed, and the end review lists it for the human to keep or reverse; go on with the run, as nothing waits on the human. Never edit the file another way, and never ask the human to edit the file or run sed on it.

When you run one of the task's final checks yourself (a live, paid or manual run no test covers, such as a smoke run), record its result before `pb gate eval` at the task's end: `pb final-check <id> --pass|--fail --note '<what happened, with no single quote>'`, with the check's `check_id` (pb refuses an id the task does not declare; `pb final-check` with no id lists the declared ids with their results); a note with a single quote goes in a file you write under `.pairingbuddy/run/input/`, passed as `--note-file <path>`. A failed final check is never set aside with `pb question add`: it is a result, not a doubt. Outside auto the task-end question asks the human about it; under the auto policy with a unit open it waits on the unit's questions, like every decision at the task's end, and the draft pull request lists it for the human. Rerun it after a fix and record the new result. Never ask the human whether to run final checks: before the draft, `pb final-check run` (when `pb status --action` names it) runs each with a command, and the pull request lists the ones that need a person under How to test locally. A check that fails there is kept as a doubt the draft lists, and the publish goes on: only when you can tell the unit's code is at fault (not the machine: a held port, a missing login) declare the work with `pb question add --new-behaviour --text '<what fails and why>'`.

When you talk to the human, all through the run, not only at a stop, use the plain names the progress pane shows, such as "your OK on the task type" or "safety-net review", not `G:type`, `pb status --action` or a stage id like `code-safety-net`. Do not name a stage like `code-scenarios`, say "auto-passed" or give a workflow id like `wf_54e3ede7`: say what happened and what comes next, as in "The task type is settled; writing scenarios now." The `!` command and the AskUserQuestion words stay exactly as the CLI gives them. Say who passed a gate: after the question box, "you answered" with the answer they clicked, as in "you answered approve on the scenarios"; after the `!` command, "you approved it with the command"; after `auto-pass`, "auto mode passed it". Only the human or auto mode passes a gate, so never say you approved a gate or answered its question, on the human's behalf or in any other words. To say how far a stage has got, relay the `say` line `pb status --action` gives, in its words. A stage's starts, restarts after a crash or a stop included, are its runs, as in "run 6 (restarted 5 times)"; its fixes are fixes, as in "fixes: 2 tried, 1 undone in a row (pb stops fixing at 3)", where the limit counts fixes undone in a row only, never the fixes tried. They are two counts, so never call either an attempt and never join them in one sentence such as "the last fix attempt".

A stage's return leads with `review` and then `result`, the end state: `result` is what the stage ended with, such as the pull request title and body a fix kept, not the first draft. In your end-of-run summary, take review outcomes only from `review`, never from `survivors` or the other finding lists further down, which are the round before any fix. Tell each finding by its plain outcome: "fixed", "left as is" or "not a real problem". When a finding reads "fixed", say it was fixed, never say it went out with the problem, and never offer `pb pr refresh` or any other fix for it.

`pb stage finish`, which the workflow's last agent runs, is the only proof a stage ran. Never read a workflow's reported status as a result: a workflow can report completed with no work done. After each workflow, `pb status` decides. If the stage did not finish, or `stop` is set, stop and report the `pb status` output.

Never do a stage's work yourself, and never call its agents directly. Once a run exists, the gate denies a direct call to a pipeline agent and names the workflow to start instead.

## Orchestrator Behavior

### Bootstrap test-config.json

1. Check if `.pairingbuddy/test-config.json` exists
2. If it exists, use it and ask nothing. The human owns that file, and a run that stops here waits for an answer no auto run can give
3. If missing, infer from: README, CLAUDE.md, plan docs, project structure
4. Give each test command a `selector_template`: the argument words that select one test, for example `["{test_file}::{test_function}"]` for pytest and `["--test-name-pattern=^{test_function}$", "{test_file}"]` for `node --test`. Without it `pb run open` refuses a unit opened as `feat` or `fix`, before any agent runs, and names each test command that lacks it and what to add, because RED and GREEN could not speak for one test
   - A Claude Code mod's tests (`claude plugin test .`) have no name filter, so give that entry the shipped helper instead: `"command": "node <root>/cli/mod-test-one.mjs"`, `"run_args": []`, `"selector_template": ["{test_file}", "{test_function}"]`, with `test_directory` the mod's folder and `file_pattern` `*.test.tsx`. With a file and a test name it runs the suite and exits 0 only when every row of that test (each case of a parametrized one) passed in that file, and 1 when one failed or none was found; with no arguments it is the whole suite and its exit code. It removes the Vite cache the suite leaves under `node_modules/`, which would make the tree dirty for `pb unit open`; a project that runs `claude plugin test .` directly should ignore `node_modules/` in `.gitignore`
5. Give it `lint_commands`: the project's lint and format checks, run with the full suite after the tests, so no task ends and no pull request starts on code the commit hook or CI would refuse. Take them from what the commit hook runs (`.pre-commit-config.yaml`, `.husky/pre-commit`) or what CLAUDE.md or the README names, as check-only commands that never fix files: `ruff check .` and `ruff format --check .`, not `ruff check --fix` or `ruff format`. With none found, leave it out, and the full run records that no lint was configured. After writing test-config.json, run `pb checks`: it lists the project's typecheck, lint and format scripts the full suite does not run. Offer to add every one it lists, so nothing CI checks is left to CI; a full run's record names any left out
   - When a lint or format check takes file paths, also give it `lint_changed_commands`: the same check without the path, to which pb adds the files a step changed, for example `["ruff check", "ruff format --check"]`. A step inside the build (a safety-net fix, a refactoring step) runs those on its own files, and every `lint_commands` check they do not cover (a type check, a build) whole, so a fix that breaks any final check is rolled back; without them it runs every `lint_commands` check whole
   - Give it `fix_commands` too: the same checks' fixing form, for example `["ruff format .", "ruff check --fix ."]` or the formatter in write mode and `eslint --fix`. A task ends only when every check is green: before each full suite pb runs them and commits what they change as the task's own, and what they leave red goes to the build. With none, propose them when a check is red: `pb config propose test-config.json fix_commands '[...]' --reason '...'`
   - Inside the build pb never runs the full suite: RED and GREEN run the one test (and the task's earlier tests), and a safety-net fix or a refactoring step runs the test files the task touched and those named for the files it changed (`test_user.py`, `user_test.go`, `user.test.ts`, `UserTest.java` for `user.*`). When the project's tests are not named for their code, give it `related_tests`: `[{"source": "src/**/*.py", "tests": ["tests/unit/{dir}/test_{stem}.py"]}]`, where `{stem}` is the source's name without its extension and `{dir}` its folder below the source glob's fixed folders. The full suite, `full_env` included, runs at the task's end and at publish. A single test that needs the full environment (a database, a local service) runs in it: list such test files in `full_test_files` in test-config.json (globs, for example `["*.db.test.ts"]`) and RED, GREEN, rechecks and a fix's or refactoring step's related test files run it under `full_env` from the start, after `full_setup_commands`, which pb runs once in a run; a test whose single run reports it skipped gets the same rerun. A test still skipped there, or whose full setup failed, is kept in its file and becomes a doubt with the reason, never deleted
6. Validate inferred config with human before writing
7. If unable to infer, ask human directly

### Bootstrap git-config.json

Do this before the first `pb unit open` when `.pairingbuddy/git-config.json` is missing, or exists with no `branch_convention` while the repo's branch names show one, since `pb unit open` would otherwise name branches `{type}/{slug}`. Do it once: when the file has a `branch_convention`, follow it and ask nothing.

1. Identify the repo's own branch and commit-subject conventions where it works: CONTRIBUTING, CLAUDE.md, the docs, the repo's skills or commands that start work, the commit hooks, and the recent branch names from `git branch -r` and subjects from `git log`
2. When the convention is clearly documented, record it without asking: `branch_convention` with `description` (the convention in the repo's words), `examples` (real names that follow it) and `pattern` (a regular expression every branch name matches), and a commit-subject convention in words in `commit.conventions`
3. When it is not clearly documented (branch names disagree, or nothing states it), or it needs a value the task or plan does not give, ask the human once: show what you found and your reading of it, and record their answer the same way. Follow it from then on. Under auto this is a setup question before any run opens, so it may be asked
4. With no convention found and none from the human, write no `branch_convention`: branches stay `{type}/{slug}`
5. Write the file, and say in one line of your report what you recorded and where you found it

When `branch_convention` is set, name each unit's branch by it yourself and pass the name with `pb unit open --branch <name>`; `pb unit open` refuses a name that fails its `pattern` and says what the convention expects. When the checkout is already on a branch made for this work (a worktree cut from the base, with no commits of its own), pass that branch's name: `pb unit open` adopts it rather than making a second branch. When the convention needs a value for the unit that you cannot derive from the task, the plan or the repo, ask the human for it before `pb unit open`, once per unit.

### State File Management

1. At cycle start, verify `.pairingbuddy/` is in `.gitignore`
2. Curate guidance (before cleanup). The curating-guidance skill does this outside Solo and in every plan task, Solo's too; the `curate_guidance` agent does it only for Solo's non-plan tasks:
   - If `human-guidance.json` has entries: review/curate existing guidance
   - If empty or missing: offer to add new persistent guidance
   - Approved entries get `"persistent": true` flag
   - With no human, under the auto policy or `claude -p`: it carries over silently and asks nothing
3. Delete all `.pairingbuddy/*.json` EXCEPT `test-config.json`, `doc-config.json`, `git-config.json`, and `human-guidance.json`; the `.pairingbuddy/reports/` folder is kept too, `reports/runs/` included
4. Write the new task to `task.json`
5. If `human-guidance.json` doesn't exist after curation, initialize with `{"guidance": []}`
6. Keep files after run for human review

**Note:** `human-guidance.json` serves two purposes:
- **Session feedback:** Agents with Human Review checkpoints append corrections during the task
- **Persistent guidance:** Entries with `"persistent": true` survive cleanup and carry over to future tasks (operational knowledge, coding preferences, project conventions)

### Human Checkpoints

After each refactor cycle:
1. Present issues found to human
2. Human decides: continue, skip remaining, or stop
3. Prevents infinite refactor loops

### Plan Loop

`_run_plan_loop(plan_path)` runs a plan one task at a time. `<plan>` is the plan's id (its folder under `.pairingbuddy/plans/` in the main checkout) or its MD path; pb reads a plan made at the repo root from a linked worktree too. Two plans can run at once, each in its own worktree: each unit records its plan, and pb ticks only that plan.

1. Run `pb plan next <plan>` first. With no plan named it takes the open unit's plan, else the only plan there is; with several it refuses and lists each with the line that picks it: never guess, take the plan the task names. Keep the `plan` it prints as `<plan>` for the steps below. It says what to do next, or refuses. When it shows `answered`, the human answered questions set aside for them, and the plan is not done. Settle each `answered` entry before the next task: an entry with a `settle` line asks pb to act (a rework, checks to run before the pull request, or a restack that moves the unit onto another unit's branch), so run that line; otherwise `pb question settle <n> --rework` when the answer means work already done must change, else `pb question settle <n> --keep`, as the answer already guides the work still to come. Over an answer pb gave itself your settle wins: `--keep` keeps a rework pb proposed, and `--rework` reopens a question pb kept on its own, so never raise the same doubt again. The human's own answer is final. Every rework is a round under the rework limits (ARCHITECTURE.md, Rework limits), so a settle of pb's own rework past the unit's 5 rounds comes back `ceiling: true`, kept with a note for the human's review: never ask for it again. The human's answer and a declared behaviour change are built past it. A follow-up unit pb added to the plan at a limit runs like any other unit. After you settle every answer, run `pb plan next` again. When it succeeds with no next task and no `answered`, the plan is done: report that and stop the loop.
   When it shows `mergeRef` and an `action`, the next task brings a ref into the branch (such as "Bring main into the branch"): pb does it itself. Run `pb unit merge <ref>` as the action says, never `pb run open` (it refuses such a task) and never `git merge` yourself: a stage's start or stop refuses while a merge is in progress. pb unit merge ticks the task once the full suite is green; a conflict is committed marked and `pb plan next` names its Mend task first. Then run `pb plan next` again. A merge found in progress is settled with `pb unit merge --continue` (or dropped with `pb unit merge --abort`).
   When it shows `openRun`, a run is already open: do not open a unit or a run, and leave the state files as they are. Follow `pb status --action` to finish that run (a stranded or killed stage: `pb stage fail`, then restart the stage at `nextAttempt`, which keeps the stage's fixes and notes; pb puts away what the stopped stage left uncommitted itself, under a rollback ref, so never ask the human about it), then continue at step 6 (code run) or 7 (publish run). A session that SessionStart says does not own the run never drives it: show the human the adopt line instead.
2. A unit is open when `.pairingbuddy/run/unit.json` exists. If no unit is open, run `pb unit open` with `--type <type> --slug <slug> --plan <plan>` (router step 1: a type you guess from the task and a short kebab-case slug made from the unit name); `--plan` names the unit and stacks it on its `Depends on` unit's PR when that is open. When it refuses with a `!` command, stop and show the human that command. A refusal that names G:next-unit (reason stack-depth) or a refused dependency (PR closed without merging, state unknown, gh failed) also ends the loop: show it to the human. When `pb unit open` or `pb run open` answers with `notices` (a unit opening on the base after a parked, unpublished earlier letter of its tracer, such as T8b after T8a, with no `Depends on` line), show each notice to the human as written and go on, since a notice is never a stop.
   When a unit is already open before a task, run `pb unit status` first. On a moved or merged base it takes the new base in itself (no stage running, clean tree, on the unit's branch) and reconciles: a branch never pushed is rebased, and a branch that was pushed or already merged its base gets a merge, never a rebase; a base move is routine, not a human step. It also adopts commits a human made on the branch between runs, and names them in `adopted`. A conflict is no refusal: pb merges with the conflicts marked and answers `conflictsLeft`, and `pb plan next` adds the task that resolves them. A refusal (a dirty tree, a rewritten history) ends the loop: show it to the human. After a rebase it re-proves the unit (remaps commits by patch-id, accepts a merge of the base and refuses any other merge or a changed or reordered commit, and re-runs the full suite at the new HEAD), so the publish run can go ahead.
3. Run the curating-guidance skill in the main context before each task. Then clean the state files with `_cleanup_state_files()`.
4. Run `pb run open --kind code --plan <plan>`, which takes the next task itself, so the session does not write `task.json` for it: pb writes the plan task there, stamped with the run.
5. Follow `pb status --action` and `pb gate eval` through the stages and G:task-end as router steps 3-4.
6. Run `pb task end`, which ticks the box and records the task (a refusal that sends the run back to a stage, or names a dirty tree the suite ran on, is handled as in the task steps above, with no human), then, unless its output has `closed`, run `pb plan next` again. A spike that is not its unit's last unticked task ends like any task, with no `closed`: its commits ride the unit's PR. When it has `closed` and `continue` (a spike that was its unit's last task: the unit closes with nothing to publish, as expected), report its `reason` and run `pb plan next` again: the next unit opens from its own base, never from the spike's branch. On `closed` without `continue`, report its `reason` and stop the loop: do not run `pb plan next` or `pb run open --kind publish`.
7. If the unit is done but not published, run `pb unit status` first (a refusal ends the loop as in step 2), then `pb run open --kind publish` and publish as router steps 6-8. When `pb run open --kind publish` returns `closed` (no commits of its own, nothing to publish), report its `reason` and run `pb plan next` again. Run `pb plan next` again only when `pb publish` returned a `url`. On `skip`, `local` or `kept-local`, or a needs-human stop, report as router step 8 says and stop the loop.
8. For any other refusal (a human task, hand-ticked boxes, a legacy unit), show it to the human with its options, and stop the loop.

Where a unit branches from is pb's decision: never offer the human a choice of base. Never ask the human a question that pb's next action or defaults already answer; under the auto policy, follow pb's next action.

Under the auto policy the human chose not to be stopped: never ask whether to go on to the next task, and never ask the human a question of your own, between tasks or inside one. When you have a doubt (a bug the task left, a choice the plan does not settle, findings to pick from), hand it to pb with `pb question add --recommend '<what you would do>' --text '<the question, with no single quote>'` (a question with a single quote goes in a file you write under `.pairingbuddy/run/input/`, passed as `--text-file <path>`). pb decides it at once, with your recommendation as its answer (with none, it goes on as the task says), writes the decision into the task, and the run goes on; the human reviews every decision at the end. Always give your recommendation: you have the context, and pb takes it as the answer. The one exception: to keep as it is a finding pb refuses as not fixed, give none (`pb question add --text '<why it stays as it is>'`): pb's answer then changes nothing, the finding is never owed again, and the draft lists it with your reason, while a `--recommend` is always a rework. What a piece of work changes decides who does it, and you declare it once: work that changes behaviour (a defect the task's review found, such as a step that never runs or a wrong result, or behaviour the code does not have yet, such as a fix refused as new behaviour with no failing test) is no doubt: declare it with `pb question add --new-behaviour --text '<it>'` (with your `--recommend` when you have one), and pb sends it to the build, which writes it test first, never to the safety net's repair-only fixer and never by going on as the task says. Taking a case out of the task (leaving a test case, or behaviour pb handed back, for later work) is no doubt either: cut it with `pb human cut-test <test_case_id or gap id>... --reason '<why, with no single quote>'`, which under the auto policy is yours to run, never a `--recommend` that says to leave it. pb records the cut as its decision, the task's end owes no test for the case, and the end review lists it with your reason. Only a real stop (a refusal, a [HUMAN] task, a failed stage) reaches the human, and pb sets it aside and names other work while any can go on: follow it, with no question box. A doubt about the next step pb names (a fix the safety net made, a line it deleted, a publish its gate passed) is a doubt like any other: hand it to pb with `pb question add` and take the step. Never end the turn to wait on it: nobody answers mid-run, and the Stop hook tells you again. At a stop, a recommended rework inside this unit (never a publish, a push or a plan change outside it) passed as `--recommend` is taken once in place of a park, and the stage runs again with it. A stop pb names is not a doubt: at a [HUMAN] task or a line only the human types, do not file a question about it, since a question there is answered by default and hides the stop. When pb's step looks wrong (it names a unit the plan no longer has, state the human changed, or a step that cannot work in pb as it stands), do not stop and do not work around pb by hand: run `pb status --action --skip '<why the named step is wrong>'` and do the next step it names. pb sets the wrong step aside without touching a commit or a branch and records it for the human to keep or reverse from /pb-questions; skipping again walks the remaining steps. A gap in pb itself (a step that cannot work, a check or route pb lacks), not in the project, is reported with `pb question add --pb-gap --text '<what is wrong in pb>'` while you go on, never by ending the turn: it goes to pb's gaps record (`.pairingbuddy/reports/pb-gaps.json`) and the unit's end review, never into the task as a decision that holds the unit. End the turn only when pb status --action says nothing can go on: the plan is done, or every remaining unit waits on something only the human can do.

The model never ticks a box and never types a `pb human` command.

### Resume and Plan Modifications

Sessions may be interrupted and resumed. The plan MD checkboxes are the sole source of truth — on resume, the orchestrator reads them and continues from the first unchecked task.

**Plan modifications between sessions:** The human may modify the plan MD between runs:
- **Add** new unchecked tasks (at the end or between existing tasks)
- **Remove** unchecked tasks that are no longer needed
- **Modify** unchecked task descriptions
- **Do not modify** checked tasks — they represent completed work with committed code

The orchestrator reads the plan fresh each session, so modifications take effect immediately.

### Error Handling

1. If agent returns error or invalid output → stop and report
2. If `implement_code` fails to make test pass → retry once with different approach (try prompting)
3. If retry fails → ask human how to proceed

### Solo Mode

When `PAIRINGBUDDY_SOLO` environment variable is `true`, the orchestrator operates autonomously. The workflow pseudocode above is **unchanged** — Solo behavior comes entirely from `_ask_human` auto-yes (see Orchestrator Functions table) and the instructions below.

**Detection:** Check `PAIRINGBUDDY_SOLO` env var at workflow start. If `true`, Solo mode is active.

**Strict scope**
- Every action must be traceable to an explicit rule in skills, contracts, or the plan
- No additions, no improvements, no "while I'm here" moments
- If rules don't cover the situation: STOP and document the gap
- No "best judgment" decisions

**Sequential execution**
- Solo follows the Plan Loop (`pb plan next`, one task at a time). On task failure, the loop must stop (not skip ahead)
- The orchestrator MUST NOT skip to the next task
- Stopping ensures the human reviews the situation
- A `[HUMAN]` task stops the Solo run. Solo does not skip it to reach the next task. When `pb plan next` refuses on a `[HUMAN]` task, Solo reports a message that names the task and says a person must do it and then pick "I did task N" in /pb-questions, then stops. Auto-yes does not apply to a `[HUMAN]` task: Solo never does it and never ticks its box.

**Resource exhaustion before stopping**
Before stopping a Solo session due to a failure or ambiguity (not on normal completion or token exhaustion):
1. Re-read the relevant skill reference files
2. Re-read contracts and architecture docs
3. Check if `CLAUDE.md` or project-specific docs have relevant guidance
4. Only stop if the path forward is still unclear after all resources are consulted
5. Document which resources were consulted in the stop report

**Bug handling**
- **Blocker bug for current task:** Fix it using the bug fix workflow. It's a dependency, not out of scope.
- **Bug in code being touched by current task:** Fix it. Consistent with quality standards.
- **Bug in unrelated code discovered by accident:** Log it in `SOLO_BUDDY_REPORT.md` but do NOT fix it. Not in scope.

**Quality compliance**
- Fix ALL issues flagged by quality agents (`identify-test-issues`, `identify-code-issues`). No exceptions.
- The orchestrator MUST NOT rationalize skipping a quality issue by claiming scope boundaries.
- If a quality agent flags it, it gets fixed — period.

**Uncommitted changes on stop**
- On session stop, uncommitted changes are left as-is in the worktree
- No `git checkout .`, `git clean`, or any form of revert

**Report generation**
Create or append to `.pairingbuddy/SOLO_BUDDY_REPORT.md` incrementally:

1. **At session start** (after first task begins):
   - **If the report does NOT exist**, create it with header:
     ```markdown
     # Solo Buddy Report

     - **Plan:** <path to plan file>
     - **Branch:** <current git branch name>
     - **Started:** <ISO 8601 timestamp>
     - **Tasks completed:** 0 of N
     - **Status:** in_progress

     ## Tasks
     ```
   - **If the report ALREADY exists** (resume), reconcile then append:
     1. Read the current plan MD to get the current task list (by title)
     2. Parse existing report task entries (`### Task N: <title>`)
     3. **Drop** entries whose task title no longer appears in the current plan (removed/replaced tasks)
     4. **Reorder** remaining entries to match the current plan's task order
     5. Rewrite the report with: preserved header, reconciled task entries, then append session separator:
     ```markdown

     ---

     ## Session resumed

     - **Resumed:** <ISO 8601 timestamp>
     - **Tasks remaining:** X of Y unchecked
     - **Status:** in_progress
     ```
     Task matching uses the task title text (after `- [x]` or `- [ ]` in the plan, after `### Task N:` in the report). This ensures the report always reflects the current plan — no stale entries from previous plan versions.

2. **After each task completes**, append a task entry:
   ```markdown
   ### Task N: <title>
   - **Status:** completed
   - **Commits:** <commit hashes with messages>
   - **Decisions made:** <decisions made during this task>
   - **Quality issues fixed:** <issues flagged and fixed>
   ```

3. **On session stop**, append a stopped entry and update the header:
   ```markdown
   ## Stopped

   - **Task:** <which task it stopped on>
   - **Reason:** <why it stopped>
   - **What was tried:** <approaches attempted>
   - **Resources consulted:** <skills, contracts, docs checked>
   - **What the human needs to do:** <actionable next steps>
   ```

**Publishing**
Solo Buddy never pushes, opens a pull request or posts anything. When the session ends (completion or stop), the work stays committed on the local branch the human set up. It reaches the remote only through `pb publish`, after the human approves G:publish.

Note: `SOLO_BUDDY_REPORT.md` lives in `.pairingbuddy/` which is gitignored. It is a local artifact for the human to review, not committed to the repository.
