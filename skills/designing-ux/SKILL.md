---
name: designing-ux
description: Creates, iterates, and manages production-ready design systems with three-tiered token architecture, Tailwind CSS output, and visual critique via Playwright MCP.
---

# Design UX Skill

## State File Mappings

State files live in `.pairingbuddy/design-ux/` at the git root of the target project.

| Variable | File | Schema |
|----------|------|--------|
| session | .pairingbuddy/design-ux/session.json | design-session.schema.json |
| direction | .pairingbuddy/design-ux/{name}/direction.json | design-direction.schema.json |
| domain_spec | .pairingbuddy/design-ux/{name}/domain-spec.json | domain-spec.schema.json |
| design_decisions | .pairingbuddy/design-ux/{name}/design-decisions.json | design-decisions.schema.json |
| tokens_generated | .pairingbuddy/design-ux/{name}/tokens-generated.json | tokens-generated.schema.json |
| config | .pairingbuddy/design-ux/{name}/config.json | design-system-config.schema.json |
| experience | .pairingbuddy/design-ux/{name}/experience.json | design-experience-config.schema.json |
| validation | .pairingbuddy/design-ux/{name}/validation.json | design-validation.schema.json |
| critique | .pairingbuddy/design-ux/{name}/critique.json | design-critique.schema.json |

Where `{name}` is the exploration name (e.g., "horizon", "aurora").

**Artifacts** (tokens/, preview.html, etc.) go to `{output_path}` which is stored in session.json and specified by the user.

## Folder Structure

```
project-root/
├── .pairingbuddy/
│   └── design-ux/
│       ├── session.json              # Tracks all explorations
│       ├── horizon/                  # State for "horizon" exploration
│       │   ├── direction.json
│       │   ├── domain-spec.json
│       │   ├── design-decisions.json
│       │   ├── tokens-generated.json
│       │   ├── config.json
│       │   ├── validation.json
│       │   └── critique.json
│       └── aurora/                   # State for "aurora" exploration
│           └── ...
└── {output_path}/                    # User-specified artifact location
    └── horizon/                      # Artifacts for "horizon"
        ├── tokens/
        │   ├── brand.json
        │   ├── alias.json
        │   └── mapped.json
        ├── tokens.css
        ├── tailwind.config.js
        ├── preview.html
        └── example.html
```

## Critical Rules

### 1. ONE agent per exploration

```
WRONG:
- Spawn 1 visual-builder agent to create 2 design systems

CORRECT:
- Run full pipeline for "horizon", wait for completion
- Run full pipeline for "aurora", wait for completion
```

### 2. Create state folders BEFORE invoking agents

```
WRONG:
1. Start the first design stage
2. Its agent tries to mkdir state folder

CORRECT:
1. Orchestrator creates .pairingbuddy/design-ux/{name}/
2. Orchestrator writes direction.json
3. THEN start the first design stage with {name} as its `name` arg
```

### 3. Ask user for output_path ONCE

At session start, ask user where artifacts should go. Store in session.json. All explorations in that session use the same base output path.

---

## Opening questions

Ask these in the main context with AskUserQuestion, before any exploration starts:

- Who will use it, and what is the one task they come to do?
- What is their world: the tools or processes they use today?
- What should it feel like?
- Are there example sites or references to look at?

Ask them before the design-domain stage starts. Pass the answers to the design-domain stage as the exploration direction.

## Opening the run

The design stages start only inside a design run. Before the first one:

1. Write `.pairingbuddy/task.json` as `{"description": "..."}`: what the user asked to have designed.
2. Run `node <pluginRoot>/cli/pb.mjs run open --kind design` from the project root, on a branch that is not protected.

When the session's design work is over, or a stage stops it, end the run with `node <pluginRoot>/cli/pb.mjs run end`.

## Committing the artifacts before a stage

A stage start puts away whatever the run left uncommitted in the repository. Before every stage start, a first start or a re-run, commit the files the design agents wrote or changed under `{output_path}`. Name each of them as `{files}`, never the whole folder, which may hold the user's own uncommitted edits:

1. `git add -- {files}`
2. `git commit -m "design: {name} artifacts" -- {files}`

If either command fails, for example when a commit hook rejects a file, do not start the stage: report the failure to the user and ask how to proceed.

Skip this when `{output_path}` is outside the repository or ignored by git, or when none of those files is uncommitted.

## Starting the design-domain stage

Start the `pairingbuddy:design-domain` workflow by name with the Workflow tool, with these args:

| Arg | Value |
|-----|-------|
| `task` | `{"description": "..."}`: what the user asked to have designed |
| `pluginRoot` | The plugin root, two levels above this skill's base directory |
| `attempt` | 1 for the first start of the stage in the run |
| `name` | The exploration name |
| `outputPath` | The output path stored in session.json |
| `stateDir` | `.pairingbuddy/design-ux` |
| `openingAnswers` | The user's answers to the opening questions above |

## Starting the design-build and design-gallery stages

Start the `pairingbuddy:design-build` and `pairingbuddy:design-gallery` workflows by name with the Workflow tool, the same way as design-domain, with these args:

| Arg | Value |
|-----|-------|
| `task` | The task passed to design-domain |
| `pluginRoot` | The plugin root, two levels above this skill's base directory |
| `attempt` | 1 for the first start of the stage in the run |
| `name` | The exploration name |
| `outputPath` | The output path stored in session.json |
| `stateDir` | `.pairingbuddy/design-ux` |

## Writing the design-domain output

When the design-domain stage finishes, write its result's `output` to `.pairingbuddy/design-ux/{name}/domain-spec.json` before the architect or any later step reads it.

## Writing the design-build output

When the design-build stage finishes, write its result's `output` to `.pairingbuddy/design-ux/{name}/config.json` before the validator, critic or gallery reads it.

## Writing the design-gallery output

When the design-gallery stage finishes, write its result's `output` to `.pairingbuddy/design-ux/gallery-output.json`.

## Re-running a stage

Start a stage again with the same args, with `attempt` set to the next attempt: one higher than its last start in the run, whichever exploration that start was for.

- A re-run for domain issues goes through the design-domain stage. Its new `output` overwrites `domain-spec.json`.
- A visual-only (tactical) iteration goes through the design-build stage. Its new `output` overwrites `config.json`.

## G:iterate

After the design-gallery stage, pb asks G:iterate: run `node <pluginRoot>/cli/pb.mjs gate eval`. Never answer it for the human.

When the answer names `<exploration> <design stage>`, for example `horizon design-build`, start that stage and the later ones with that exploration's `name`, at the next attempt, following the Workflow from that stage on, with the gallery last. G:iterate then asks again.

The human answers G:iterate before `pb run end`.

## When a stage stops or does not start

A stage that returns a `stopReason`, or a stage that does not start, ends the exploration:

- Write no state file from that stage.
- Start no later stage or agent for that exploration.
- Report the `stopReason`, or why the stage did not start, to the user and ask how to proceed.

## Overview

Creates, iterates, and manages production-ready design systems. Generates three-tiered token architecture (brand, alias, mapped), interactive HTML visualization, and Tailwind CSS configuration.

## Agents

**Workflow:** Explorer → Architect → Token Generator → Visual Builder → Validator → Critic

| Agent | Output | Purpose |
|-------|--------|---------|
| `design-ux-explorer` | returns domain-spec.json content | Domain grounding |
| `design-ux-architect` | design-decisions.json | Strategic design decisions |
| `design-ux-token-generator` | tokens/, tokens.css, tailwind.config.js | Token architecture |
| `design-ux-visual-builder` | preview.html, example.html | HTML artifacts |
| `design-ux-validator` | validation.json | Structural validation |
| `design-ux-critic` | critique.json | UX critique with change_level |
| `design-ux-gallery-generator` | index.html, comparison.html, screenshots/ | Web gallery output |

**Iteration routing:**
- Strategic issues → Re-run from Architect
- Tactical issues → Start design-build again only

## Multiple Explorations

Run multiple explorations one at a time: the run holds one active stage, so finish one exploration before starting the next. Track in session.json with status: `exploring`, `building`, `validating`, `critiquing`, `complete`.


## How to Execute This Workflow

The Workflow section below contains Python pseudocode - a specification, not executable code. This section explains how to interpret and execute it.

### Reading the Pseudocode

- **Function calls** map to agent invocations
- **Variable names** map to JSON file paths (see State File Mappings)
- **Underscores** in function names become **hyphens** in agent names
  - `design_ux_architect()` → agent `design-ux-architect`
- `_start_stage("<stage>", ...)` starts that workflow with the Workflow tool (see the stage sections above)

### Agent Invocation

Each agent function call translates to a Task tool invocation:

```
Task tool:
  subagent_type: pairingbuddy:<agent-name>
```

Agents are self-contained - they know what to read (Input section), what to do (Instructions), and what to write (Output section). No prompt needed.

### Control Flow

Interpret control flow statements as orchestration logic:

- `validation = design_ux_validator(...)` then `if not validation.ready_for_critique:` → Invoke agent, then check if validation.json has `ready_for_critique: false`
- `critique = design_ux_critic(...)` then `if _has_domain_issues(critique):` → Invoke agent, then check if critique.json has any priority_issues with `change_level: "domain"`
- `if _has_strategic_issues(critique):` → Check if critique.json has any priority_issues with `change_level: "strategic"`
- `while iteration < max_iterations:` → Loop until iteration limit reached

### Orchestrator Functions

Functions prefixed with `_` are **orchestrator logic**, not agent calls. The orchestrator implements these directly:

| Function | Behavior |
|----------|----------|
| `_setup_exploration(name, output_path, brief)` | Create state folder, session.json entry, direction.json, output folder |
| `_start_stage(stage, name, output_path)` | Start the `pairingbuddy:<stage>` workflow with the Workflow tool |
| `_has_domain_issues(critique)` | Check if any priority_issues have `change_level: "domain"` |
| `_has_strategic_issues(critique)` | Check if any priority_issues have `change_level: "strategic"` |
| `_ask_human(question)` | Present question to human, return response |

## Workflow

```python
# Setup
explorations = _ask_exploration_names()
output_path = _ask_output_path()

# One exploration at a time: each is finished before the next starts
for name in explorations:
    _setup_exploration(name, output_path, brief)  # Creates folders, session.json, direction.json
    iteration, first_iteration, critique = 0, True, None  # nothing carries over from the last exploration

    # Domain exploration (runs first)
    domain_spec = _start_stage("design-domain", name, output_path)

    # Generation loop
    while iteration < max_iterations:
        # Domain issues: re-run design-domain to refine domain understanding
        if _has_domain_issues(critique):
            domain_spec = _start_stage("design-domain", name, output_path)

        # First iteration, domain issues, or strategic issues: run architect + tokens
        if first_iteration or _has_domain_issues(critique) or _has_strategic_issues(critique):
            design_decisions = design_ux_architect(name, output_path)
            tokens_generated = design_ux_token_generator(name, output_path)

        # Always run design-build
        config = _start_stage("design-build", name, output_path)

        # Validation
        validation = design_ux_validator(name, output_path)
        if not validation.ready_for_critique:
            continue

        # Critique
        critique = design_ux_critic(name, output_path)

        # Human checkpoint
        response = _ask_human("Continue, adjust, or done?")
        if response == "done":
            break

# Once, after all explorations complete
gallery_output = _start_stage("design-gallery", name, output_path)
```

## Orchestrator Behavior

### State File Management

- State files: `.pairingbuddy/design-ux/{name}/`
- Artifacts: `{output_path}/`
- Agents receive `{name}` and `{output_path}` parameters

### Human Checkpoints

Pause for human review after each iteration cycle.

### Playwright

Check for Playwright MCP at start. If unavailable, offer generation-only mode. See [playwright-setup.md](./playwright-setup.md) for server configuration.

### Error Handling

- If agents fail: report to human, ask how to proceed
- If color produces poor contrast: warn human, suggest alternatives
- If brand colors conflict with accessibility: show conflict, propose adjusted colors, let human decide

## Skill Evolution

**This skill will evolve.** During use:
1. Note what doesn't work well
2. Propose improvements
3. Update this SKILL.md as needed
