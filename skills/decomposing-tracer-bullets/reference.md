# Tracer Bullet Methodology Reference

## Contents

- [What is a Tracer Bullet?](#what-is-a-tracer-bullet)
- [Core Principles](#core-principles)
- [How to Identify TB Boundaries](#how-to-identify-tb-boundaries)
- [Patterns](#patterns)
- [Anti-Patterns](#anti-patterns)
- [Inline Spikes](#inline-spikes)
- [Relationship to TDD](#relationship-to-tdd)

## What is a Tracer Bullet?

A tracer bullet is a thin slice that runs end to end through every layer the finished feature needs, and ends in something the human can run, see or use: a command, a page, a job, an API call, plus how they will check it. It is never a code change, a refactor, a migration on its own, or a layer. The metaphor comes from military practice: soldiers fire visible tracer rounds to confirm their aim before committing to a full burst. In software, each tracer bullet proves a path through the system works before building more on top of it.

The key insight: **each tracer bullet is a complete, working feature** — not a prototype, not a stub, not a scaffold. It's thin, but it's real.

### Demo and Entry Point

Every slice states two things in the human's terms:

- **Demo:** what the human can do at its end that they could not before. "Run the export against my local database and open the full report file", not "report writer module done".
- **Entry point:** how it is run. `report-export --out nightly.csv`, the nightly job run on its schedule, `GET /reports/nightly`, the reports page. Never only the test suite.

The proposal shown to the human leads with these, slice by slice. The code each slice takes comes after, as its tasks.

## Core Principles

### 1. End-to-End Through All Layers

Every tracer bullet must touch all the layers it will eventually need. If the feature involves UI, API, business logic, and storage, then TB1 touches all four — even if it only handles the simplest possible case.

End to end means through the real code paths, not through main or staging. Each external service the work talks to (an API, webhooks or events, sending email) sits behind a fake built on its known behaviour: contract tests, recorded responses or fakes, so the suite proves the integration without the live service.

**Right:** TB1 handles a single item, happy path, through all layers.
**Wrong:** TB1 builds all the database models. TB2 builds all the API endpoints. TB3 builds the UI.

### 2. Minimal Increment

Each TB adds the minimum needed to deliver its goal. TB1 is the simplest useful path. TB2 adds exactly one dimension (error handling, or multiple items, or a second entity type). Never add two dimensions at once.

### 3. YAGNI Alignment

You can stop after any TB and have something that works. This means:
- TB1 works on its own, proven by its tests (it is not deployed: nothing reaches main or staging before feature parity)
- Each subsequent TB adds value but is not required
- If requirements change after TB3, you haven't wasted work on TB7

### 4. Verification at the End

Every TB ends with an automated verification task: e2e tests, integration tests, browser checks (Playwright), a scripted run of its entry point, or a combination. What truly needs a person waits for the plan's one final `[HUMAN]` task.

The verification task is a first-class task in the plan, not an afterthought.

### 5. Learning Flows Forward

What you learn building TB1 informs how you approach TB2. Discoveries, constraints, and edge cases found in earlier TBs refine the plan for later ones. This is a feature, not a bug — the plan evolves as understanding deepens.

## How to Identify TB Boundaries

### Start with the Simplest Path

TB1 should be the absolute simplest end-to-end path:
- Single item (not a collection)
- Happy path only (no error handling)
- Hardcoded or minimal configuration
- The most common use case

### Follow the Human's Order

When the human's goal names stages, the slices follow them in that order. "First a command I run locally, then the same thing on a schedule, then send the file automatically" is three slices, in that order, each a widening of the same path. If the order is unclear, brainstorming confirms it before decomposition starts. A stage in a shared environment such as staging is built and proven by tests on the branch; deploying it there waits for the plan's final task.

### Add One Dimension Per TB

Each subsequent TB widens or hardens the same path by exactly one new dimension:

| TB | What it adds |
|----|-------------|
| TB1 | Single item, happy path |
| TB2 | Error handling for TB1's path |
| TB3 | Multiple items / collection support |
| TB4 | Edge cases and validation |
| TB5 | Performance or scaling concerns |
| TB6 | Advanced features |

This is illustrative — the actual dimensions depend on the feature.

### Natural Stopping Points

TB boundaries should align with points where the work would give value once it ships. Ask: "If we stopped here, would users benefit?" If yes, it's a good boundary. Shipping itself waits: nothing reaches the main branch until the new work is at feature parity with what main already does, so a TB boundary is never a merge to main or a deploy.

### Independent Value

Each TB should deliver something independently valuable. If TB3 only makes sense with TB4, they should be one TB.

## Patterns

### Single Before Collection

Build the system to handle one thing before handling many. One user, one order, one notification. The collection handling is a separate TB.

### Happy Path Before Errors

Make it work for the expected case first. Error handling, validation, and edge cases come in subsequent TBs. This proves the architecture before adding complexity.

### Synchronous Before Asynchronous

Build it synchronous first. Adding async processing, queues, or background jobs is a separate TB that builds on a working synchronous foundation.

### Read Before Write

If the feature involves both reading and writing data, start with read. Reading is simpler and proves the data model works before adding mutation complexity.

### Core Before Extensions

Build the core feature before adding extensions, plugins, or configurability. Extensions are separate TBs.

## Anti-Patterns

### Slicing by Code Change or by Layer

**Wrong:** A nightly report export, sliced by what changes in the code:

| TB | Name |
|----|------|
| TB1 | Writer outputs a file, totals left empty |
| TB2 | Logger cleanup |
| TB3 | Totals + migration |
| TB4 | Currency rounding |
| TB5 | Spike |

None of these says what the human can run. "Logger cleanup" and "migration" are diffs; "Spike" is a question. The human cannot tell what each slice does, and nothing works end to end until the last one.

**Right:** The same export, sliced by what the human can do, in the order their goal implies:

| TB | Demo | Entry point |
|----|------|-------------|
| TB1 | Run the export against my local database and open the full report file | `report-export --out nightly.csv` |
| TB2 | See last night's file in the output folder, written by the scheduled job, which retries, catches up a missed run and alerts on failure | the nightly export job, run on its schedule |
| TB3 | The stored file reaches its recipients without anyone sending it | the job's delivery step, checked against a fake mail service built on the real one's known behaviour |

The migration and the logger cleanup are tasks inside TB1, whose path needs them. None of the slices merges to main or deploys: the one staging run, with the job deployed there, is the plan's final task. The spike is a task inside the slice whose path needs its answer.

A cross-cutting fix is a slice of its own only when it is independently shippable value the human can run.

### Horizontal Slicing

**Wrong:** Build all models first, then all controllers, then all views.

This is the most common mistake. It produces no working functionality until everything is done. If anything is wrong in the model layer, you don't find out until you try to wire it to the controller.

**Right:** Build one thin vertical slice through all layers.

### Infrastructure Before Features

**Wrong:** Set up the build system, CI/CD pipeline, monitoring, and logging before writing any feature code.

Infrastructure should be added as needed by features, not built speculatively.

**Right:** TB1 includes the minimum infrastructure needed to make it work. Additional infrastructure comes in later TBs.

### Gold-Plating Early TBs

**Wrong:** Make TB1 production-perfect with full error handling, logging, monitoring, and documentation.

Early TBs exist to prove the path works. Polish comes later. If your assumptions about the path are wrong, the polish is wasted.

**Right:** TB1 is functional but minimal. Polish is a later TB.

### Non-Verifiable TBs

**Wrong:** A TB that "sets up the database schema" with no way to verify it works.

Every TB must have a verification task that proves it works end-to-end.

**Right:** Every TB ends with a concrete verification that demonstrates working functionality: the human runs its entry point on the real path.

### Shipping Before Feature Parity

**Wrong:** TB1 merges to main and deploys to staging so the next slices can build on it there.

Main and the shared environment break while pieces are missing. Every slice is built and proven on its own stacked branch instead, the plan ends with green builds and open pull requests, and the one staging run is the plan's final task. Only what that run finds is fixed after it.

## Inline Spikes

When a TB depends on a technical unknown, insert a spike task before the implementation, inside that TB. A spike is never a slice of its own:

1. **Identify the unknown:** "Can library X handle our throughput requirements?"
2. **Insert spike task:** A focused exploration that answers the question
3. **Spike completes:** Answer informs the implementation approach
4. **Continue with implementation:** Now you know how to proceed

Spikes are time-boxed. If the spike doesn't resolve the unknown, the implementation takes the safest option it found and pb re-plans from there.

## Relationship to TDD

Tracer bullets and TDD are complementary:

- **TB level:** Determines WHAT to build (scope and order)
- **Task level:** Each task within a TB follows RED-GREEN-REFACTOR
- **Verification task:** May include e2e tests that exercise the full TB path

The TB verification task is itself a first-class task that goes through the TDD workflow. It produces automated checks (integration tests, e2e tests, browser checks, scripted runs), chosen at execution time for the specific TB.
