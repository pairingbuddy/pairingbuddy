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
| **End-to-end** | Each TB delivers something that works through all layers |
| **Runnable** | Each TB ends in a demo the human runs, sees or uses, through a named entry point |
| **The human's order** | Slices follow the order the human's own goal implies (local first, then the environment, then the automation) |
| **Fixes ride along** | A cross-cutting fix (logging, a migration, a rename) is a task inside the slice whose path needs it, never a slice |
| **Green at every task** | Every task leaves the whole test suite green. A removal or rename others still use is added next to the old one, its readers move over, and the old one goes in a later task, once nothing reads it |
| **Minimal** | The thinnest useful slice — no gold-plating |
| **YAGNI** | You can stop after any TB and have something useful |
| **Verified** | Each TB ends with an automated verification task: no person needed until the plan's one final `[HUMAN]` task |
| **Learning flows forward** | What you learn in TB1 informs TB2 |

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

### Inline Spikes

When a TB depends on an unknown, insert a spike task before the implementation tasks. The spike answers the question, then implementation proceeds with confidence.

### Relationship to TDD

Each task within a TB is designed for RED-GREEN-REFACTOR. The TB verification task is automated: e2e tests, integration tests, browser checks or a scripted run of its entry point.
