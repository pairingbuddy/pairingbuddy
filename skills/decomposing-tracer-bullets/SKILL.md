---
name: decomposing-tracer-bullets
description: Tracer bullet methodology for decomposing features into thin end-to-end slices. Covers slice identification, YAGNI alignment, verification tasks, inline spikes, and common anti-patterns.
---

# Decomposing Tracer Bullets

Reference material for decomposing features into thin end-to-end slices using tracer bullet methodology.

## Contents

- [Quick Reference](#quick-reference) - Core principles and patterns at a glance
- [Detailed Patterns](./reference.md) - Deep dive with examples and anti-patterns

## Quick Reference

### What is a Tracer Bullet?

A thin slice that runs end to end through every layer the finished feature needs, and ends in something the human can run, see or use: a command, a page, a job, an API call, plus how they will check it. It is never a code change, a refactor, a migration on its own, or a layer. Named after the military concept: fire a visible round to see if it hits the target before committing full ammunition. Each tracer bullet proves the path works, then subsequent bullets widen and harden the same path: more fields, a new environment, a schedule, resilience, delivery.

Every slice states its **demo** (in the human's terms, what they can do at its end that they could not before) and its **entry point** (how it is run). `pb plan slices <plan id>` flags a slice with no demo or entry point, one whose name or demo names code work, a layer or a spike, and one whose entry point only runs the tests.

### Core Principles

| Principle | Meaning |
|-----------|---------|
| **End-to-end** | Each TB delivers something that works through all layers: the real code paths, with external services behind tested fakes, never through main or staging |
| **Runnable** | Each TB ends in a demo the human runs, sees or uses, through a named entry point |
| **The human's order** | Slices follow the order the human's own goal implies (local first, then the environment, then the automation) |
| **Fixes ride along** | A cross-cutting fix (logging, a migration, a rename) is a task inside the slice whose path needs it, never a slice |
| **Green at every task** | Every task leaves the whole test suite green. A removal or rename others still use is added next to the old one, its readers move over, and the old one goes in a later task, once nothing reads it |
| **Minimal** | The thinnest useful slice — no gold-plating |
| **YAGNI** | You can stop after any TB and have something useful |
| **Verified** | Each TB ends with an automated verification task: no person needed until the plan's one final `[HUMAN]` task |
| **Learning flows forward** | What you learn in TB1 informs TB2 |

### Main Stays Unbroken

Nothing reaches the main branch until the new work is at feature parity with what main already does, so no slice merges to main, promotes or deploys while pieces are missing.
Every task is built and proven on its own stacked branch, and the run ends with green builds and open pull requests.
Confidence comes from the test pyramid: every external service the work talks to (an API, webhooks or events, sending email) is covered by tests built on its known behaviour, with contract tests, recorded responses or fakes, so the suite proves the integration without the live service.
Nothing is deployed to staging or any other shared environment before the plan's final task, the one human sanity check at the end.
Only what that last staging run finds (a bug, a gap in coverage) is fixed after it; everything else is done before.
Taking main into a feature branch is fine: it brings main's work in and breaks nothing.

### Slice Ordering Patterns

- Single item before collection
- Happy path before error handling
- Synchronous before asynchronous
- Read before write
- Core before extensions

### Anti-Patterns

| Anti-Pattern | Why It Fails |
|--------------|-------------|
| Slicing by code change or by layer ("logger cleanup", "add migration", "all models") | Nothing the human can run until the last slice; each "slice" is a diff, not a demo |
| Horizontal slicing (all models, then all controllers) | No working E2E path until everything is done |
| A spike as a slice of its own | A spike answers a question; it is a task inside the slice whose path needs the answer |
| Infrastructure before features | Building foundations without proving they support anything |
| Gold-plating early TBs | Wasted effort if assumptions are wrong |
| TBs that can't be verified independently | No confidence that the slice works |
| A slice that merges to main or deploys to staging | Main or the shared environment breaks while pieces are missing; main gets the work only at feature parity |
| A slice proven only against a live external service | The suite cannot prove it alone; cover the service with contract tests, recorded responses or fakes |

### Inline Spikes

When a TB depends on an unknown, insert a spike task before the implementation tasks. The spike answers the question, then implementation proceeds with confidence.

### Relationship to TDD

Each task within a TB is designed for RED-GREEN-REFACTOR. The TB verification task is automated: e2e tests, integration tests, browser checks or a scripted run of its entry point.
