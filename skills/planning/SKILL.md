---
name: planning
description: Orchestrates planning workflow using tracer bullet methodology. Brainstorms requirements, solidifies architecture, decomposes into tracer bullets, and sequences TDD-ready tasks. Writes plan as markdown with checkboxes.
---

# Planning Orchestrator

Orchestrates the planning workflow by invoking specialized agents via the Task tool. Each agent reads input JSON, performs one operation, writes output JSON. The final output is a markdown plan document with rich, self-contained task descriptions ready for `/pairingbuddy:code`.

**The plan runs without the human.** A plan is written so pb can run it start to end with no human: the human talks it through now, then comes back only at the end. Everything an agent can do is pb's, as a task or its own work: branches, config, setup commands, local services (a container, a dev server), and a test runner for every folder a task tests. Each slice is verified by automated checks: tests, browser checks (Playwright), scripted runs of its entry point. Only what truly needs a person goes into one final `[HUMAN]` task, the plan's last task, with exact steps. The plan is a starting point: when a task shows it wrong, pb re-plans and goes on.

## CRITICAL: Follow the Workflow Exactly

**You MUST follow the workflow pseudocode exactly as specified.** Do not skip steps, reorder agents, or deviate from the sequence. The workflow exists because each agent depends on the output of prior agents.

If you think a step doesn't apply, you are probably wrong. The workflow handles edge cases. Follow it.

## State File Mappings

Each plan has a folder of its own, `.pairingbuddy/plans/{plan_id}/`, in the main checkout of the target project, so two plans never share a file. `{plan_id}` is the plan's id, a slug of its title made unique by `pb plan new`. A plan made at the repo root can run in any linked worktree: pb reads it from the main checkout.

| Variable | File | Schema |
|----------|------|--------|
| plan_config | .pairingbuddy/plans/{plan_id}/plan-config.json | plan-config.schema.json |
| plan_requirements | .pairingbuddy/plans/{plan_id}/plan-requirements.json | plan-requirements.schema.json |
| plan_architecture | .pairingbuddy/plans/{plan_id}/plan-architecture.json | plan-architecture.schema.json |
| plan_tracer_bullets | .pairingbuddy/plans/{plan_id}/plan-tracer-bullets.json | plan-tracer-bullets.schema.json |
| plan_md | .pairingbuddy/plans/{plan_id}/plan.md (plan_config.output_path) | |
| human_guidance | .pairingbuddy/human-guidance.json | human-guidance.schema.json |

## How to Execute This Workflow

The Workflow section below contains Python pseudocode - a specification, not executable code. This section explains how to interpret and execute it.

### Reading the Pseudocode

- **Function calls** map to agent invocations
- **Variable names** map to JSON file paths (see State File Mappings)
- **Underscores** in function names become **hyphens** in agent names
  - `brainstorm_requirements()` → agent `brainstorm-requirements`

### Agent Invocation

Each function call translates to a Task tool invocation:

```
Task tool:
  subagent_type: pairingbuddy:<agent-name>
```

Agents are self-contained - they know what to read (Input section), what to do (Instructions), and what to write (Output section). The prompt only names the plan and pb: `plan_id: <id>` and `pb: node <root>/cli/pb.mjs` (`<root>` as in "Choose the plan").

### Control Flow

Interpret control flow statements as orchestration logic:

- `if condition:` → Check the condition and branch accordingly
- `_ask_human(question)` → Present question to human, return response

### Orchestrator Functions

Functions prefixed with `_` are **orchestrator logic**, not agent calls. The orchestrator implements these directly:

| Function | Behavior |
|----------|----------|
| `_new_plan(title)` | **MANDATORY for a fresh plan.** Run `pb plan new '<title>'`. It makes the plan's own folder under `.pairingbuddy/plans/`, never one another plan holds, with its `plan-config.json` (`output_path` is the plan's own `plan.md`), and prints its `id`. That id is `{plan_id}` from then on. Never write into another plan's folder, and never reuse an id for a new plan. |
| `_ask_human(question)` | Present question to human, return response |
| `_stop(message)` | Stop workflow execution and report message to human |
| `_choose_existing_plan()` | Run `pb plan list`. When it lists plans, show each (id, title, done/total) and ask whether to revise one of them (by id) or make a new plan. Returns the chosen id, or none for a new plan |
| `_check_slices(plan_id)` | Run the Slice Check below: `pb plan slices <plan_id>`, and while it lists problems, invoke `decompose_tracer_bullets` again with them as feedback |
| `_open_plan_run(plan_id, replan=True, plan_text=plan_md)` | Run the Plan Run step below: `pb run open --kind plan`, then start the plan stage as `pb status --action` says. For a re-plan, start the stage with the Workflow tool args `planId: <plan_id>`, `replan: true` and `planText: <the old plan text>`; the stage works out the re-plan input and stages itself and returns `{plan, notes}`. With `planId` alone it is a fresh plan |
| `replanInput(plan_md)` | What a re-plan reads: the plan's section headings plus only its unchecked tasks (shared-node replan.mjs, inlined into the plan stage, which calls it) |
| `replanStages()` | The stages a re-plan runs: plan-architecture onward, never the brainstorm (shared-node replan.mjs, called by the plan stage) |
| `mergeReplan(plan_md, sequenced_plan_text)` | Merge the re-planned text into the old plan: checked tasks and their `PR:` lines come back byte for byte; returns `{plan, notes}` (shared-node replan.mjs, called by the plan stage) |
| `_write_file(path, text)` | Write `text` to the file at `path`, replacing its content |
| `_ask_gate(gate)` | Run the Plan Done Gate below: `pb gate eval`, then follow `pb status --action` |
| `_read_plan_md(path)` | Read plan MD file and return parsed content |
| `_count_completed(plan_md)` | Count tasks with `- [x]` checkboxes |
| `_count_total(plan_md)` | Count total tasks (both `- [ ]` and `- [x]`) |

These functions handle coordination, human interaction, and control flow that doesn't belong in agents.

## Workflow

**Prerequisites:** Before starting, know which plan this run plans. See "Choose the plan" in Orchestrator Behavior.

```python
# Revise an existing plan, by its id, or make a new one
plan_id = _choose_existing_plan()
if plan_id:
    plan_md = _read_plan_md(plan_config.output_path)
    completed = _count_completed(plan_md)
    total = _count_total(plan_md)

    choice = _ask_human(f"Existing plan: {completed}/{total} tasks done. Resume, re-plan remaining, or start fresh?")

    if choice == "resume":
        _stop("Plan unchanged. Use /code to continue execution.")
    elif choice == "re-plan":
        # Re-plan reads only the sections plus the unchecked tasks, starts at plan-architecture,
        # and rewrites only unchecked tasks: checked tasks and their PR: lines stay byte-identical
        # Open the run first, as the fresh flow does. The plan stage then does the work, once.
        merged = _open_plan_run(plan_id, replan=True, plan_text=plan_md)  # returns the stage result {plan, notes}
        # Inside that stage: replanInput(plan_md), then replanStages() (solidify_architecture(...),
        # decompose_tracer_bullets(...), sequence_tasks(...), plan-check), then
        # mergeReplan(plan_md, the sequenced plan text). The stage does not run the Slice Check.
        # Do not run those agents or the merge again here.
        _write_file(plan_config.output_path, merged.plan)
        _ask_gate("G:plan-done")  # the re-plan ends with the same final human round
        _stop("Plan updated at: " + plan_config.output_path)
    # else: fall through to fresh plan

# Fresh plan flow

# Curate guidance from previous session (always runs - handles review and bootstrap)
human_guidance = curate_guidance(human_guidance, task)

# A new plan gets a folder of its own (MANDATORY - do not skip): nothing of another plan is touched
plan_id = _new_plan(title)

# Open the plan run (see Plan Run): pb run open --kind plan, then start the plan stage with the Workflow tool
# as pb status --action says
_open_plan_run(plan_id)

# Phase 1: Discover
plan_requirements = brainstorm_requirements(plan_config)

# Phase 2: Structure
plan_architecture = solidify_architecture(plan_requirements, plan_config)

# Phase 3: Decompose
plan_tracer_bullets = decompose_tracer_bullets(plan_requirements, plan_architecture, plan_config)
plan_tracer_bullets = _check_slices(plan_id)  # MANDATORY: every slice ends in something the human can run

# Phase 4: Sequence and write plan
plan_config = sequence_tasks(plan_tracer_bullets, plan_requirements, plan_architecture, plan_config)

# Final human round: G:plan-done (see Plan Done Gate)
_ask_gate("G:plan-done")  # pb gate eval; asks the human even in auto mode, parks the plan run while other work goes on

_stop("Plan complete. Find your plan at: " + plan_config.output_path + " (id " + plan_id + ")")
```

## Orchestrator Behavior

### Choose the plan

`<root>` is the plugin root, two levels above this skill's base directory; `pb` means `node <root>/cli/pb.mjs`, run as its own Bash command from the project root.

1. Run `pb plan list`. An old single `.pairingbuddy/plan/` folder is moved into a folder of its own on that first read, its plan document left where it was.
2. When plans exist, show them and ask the human: revise one (name its id) or make a new plan. Revising writes only into that plan's own folder.
3. For a new plan, ask the human for its title (a human-readable name), then run `pb plan new '<title>'` and keep the `id` it prints as `{plan_id}`. Its `plan-config.json` already names the plan's own `plan.md` as `output_path`.
4. Ask the human for paths to any existing relevant documents (requirements, architecture, spike findings, design docs), and for each, what type it is (requirements, architecture, design, spike, other). Add them to that plan's `plan-config.json` as `existing_docs`. Leave `output_path` as pb wrote it.
5. Pass `plan_id: <id>` and `pb: node <root>/cli/pb.mjs` in the prompt of every planning agent.

### State File Management

1. At workflow start, verify `.pairingbuddy/` is in `.gitignore`
1. The plan MD lives in the plan's own folder, under `.pairingbuddy/`, which git ignores: pb ticks its boxes and writes PR lines into it as the work goes, and `pb run open`, `pb plan next`, `pb task end` and `pb publish` refuse a tracked plan
2. Invoke `curate_guidance` agent (before the new plan's folder is made):
   - If `human-guidance.json` has entries: review/curate existing guidance
   - If empty or missing: offer to add new persistent guidance
3. Never delete or overwrite another plan's folder: a fresh plan starts in a new folder, so there is nothing to clean
4. Keep files after run for human review

**Note:** Plan state files live in `.pairingbuddy/plans/{plan_id}/`, isolated from `/code`'s state in `.pairingbuddy/` and from every other plan. The plan runs with `/pairingbuddy:code`, from the root or a worktree: `pb plan next <plan_id>` names it.

### Plan Run

`_open_plan_run(plan_id)` or `_open_plan_run(plan_id, replan=True, plan_text=plan_md)`: for a new plan, right after `pb plan new`; for a re-plan, right after the human chooses to re-plan and before any plan agent runs. Every start of the plan stage, for a new plan as for a re-plan, passes the Workflow tool arg `planId` (the plan's id); without it the stage stops. A re-plan also passes `replan: true` and `planText` (the old plan text), so the stage runs only the re-plan stages and merges the result; a re-plan without `planText` stops too. Run `pb run open --kind plan` as its own Bash command from the project root. Then run `pb status --action` and follow it to start the plan stage: it names the stage, which you start with the Workflow tool. The plan run is open before the plan agents run and before G:plan-done is asked.

### Slice Check

A tracer bullet is a thin slice through every layer the finished feature needs, ending in something the human can run, see or use: never a code change, a refactor, a migration on its own, or a layer. After `decompose_tracer_bullets` writes its slices and before `sequence_tasks`, check them with pb. Run `node <root>/cli/pb.mjs plan slices <plan_id>` as its own Bash command from the project root, with nothing around it, and read its `slices` and `problems`. A problem is a slice with no `demo` (what the human can do at its end that they could not before) or no `entry_point` (how it is run), a slice whose name or demo names code work, a layer or a spike, or an entry point that only runs the tests. When the list is not empty, show the problems to the human and invoke `decompose_tracer_bullets` again with them as feedback, then check again. A flagged cross-cutting fix stays a slice only when the human says it is independently shippable value they can run.

### Plan Check

After `sequence_tasks` writes the plan and before the final `_stop`, check it with pb. `<root>` is the plugin root, two levels above this skill's base directory. Run `node <root>/cli/pb.mjs plan next <plan_id> --dry-run` as its own Bash command from the project root, with nothing around it, and read its `problems` list. When that list is not empty, show the problems to the human and invoke `sequence_tasks` again with them as feedback, then check again. Then read `.pairingbuddy/test-config.json`: every folder a task of the plan tests needs a runner there, so add each missing one now, while the human is at hand, the way the coding skill's Bootstrap test-config.json does.

### Plan Done Gate

After the Plan Check passes and before the final `_stop`, run `node <root>/cli/pb.mjs gate eval` as its own Bash command: G:plan-done is the final human round of planning. It asks the human even in auto mode, and is skipped only after the human's explicit "go plan and then execute" answer. On `needs-human`, run `pb status --action` and do what it says: when other work can go on it names `pb unit park`, which parks the plan run, so run it and go on with that work. Only when nothing else can go on does it say to ask the human with AskUserQuestion, passing its `question` exactly as `pb gate eval` gave it. Then run `pb status --action` again.

### Human Checkpoints

After each agent:
1. Present results to human
2. Human decides: approve, provide feedback (agent redoes work), or stop
3. This is built into each agent's Step 3: Human Review workflow

### The Draft Page

The human talks the plan through with the whole draft in front of them, never raw JSON. Before every question it asks, a planning agent writes its draft so far and runs `pb plan draft <plan_id>`: one page, `.pairingbuddy/plans/{plan_id}/draft.html`, in the look of every pb page, with each planning step written so far as a section, the newest first. It opens the page the first time; after that the open page reloads itself, so no new tab opens. The question names the page. When the human asks you to open or show the plan or its files, run `pb plan draft <plan_id>` yourself and give them the `page` it prints, never the JSON files. A page that is already open is not opened again: give its path.

### Error Handling

1. If agent returns error or invalid output → stop and report
2. If any step fails → ask human how to proceed
