---
name: enumerating-tests
description: Provides patterns and anti-patterns for enumerating test scenarios. Use when analyzing requirements to identify what to test. Covers enumeration techniques, common mistakes, and when to stop enumerating.
---

# Enumerating Tests

Reference material for discovering and listing test scenarios before writing code.

## Contents

- [Quick Reference](#quick-reference) - Enumeration at a glance
- [Detailed Patterns](./reference.md) - Deep dive with examples

## Quick Reference

### Enumeration Anti-Patterns

| Anti-Pattern | Example | Fix |
|--------------|---------|-----|
| **Implementation details** | "modifies list in-place" | Test observable behavior: "sorts items descending" |
| **Context variations** | "works when called from ServiceA" | Only test if behavior differs |
| **Verification steps** | "verifies items are in order" | That's an assertion, not a test |
| **Redundant variations** | 3 tests for "handles None/empty/missing" | One test: "treats missing values as zero" |
| **Live-run criteria as tests** | "S1 to S6 pass live within their caps", "a file of live smoke results exists" | No code change can pass it: make it a final check, run live at the end. Test the code the live run uses instead |
| **pb's own final checks as tests** | "full-suite-passes", "lint-and-format-clean", "the full suite and lint pass is the acceptance run" | pb runs the full suite, lint and format itself at every task's end. Drop them: a test for one runs the whole suite inside the suite. Not a `final_checks` entry either |
| **Heavy tests** | A test that builds whole repos or runs the CLI end to end for each case | Test each rule as a pure function; keep at most one wiring test. pb sends back a new test over its runner's `max_test_seconds` (default 5) |

### Enumeration Categories

| Category | What to Look For |
|----------|------------------|
| **Happy Path** | Main success scenarios |
| **Edge Cases** | Boundary conditions, unusual but valid inputs |
| **Error Handling** | Invalid inputs, failure scenarios |
| **Boundary Conditions** | Values at limits of acceptable ranges |
| **Integration Points** | External system interactions |
| **State Transitions** | Different states the system can be in |

### Bug Fix Family Search

A bug fix is fixed twice: the reported case, and its family. First name the mechanism: the wrong assumption, missing check or bad combination that makes the reported case fail, not just the line where it shows. Then search for every other place it can bite:

| Technique | What to Look For |
|-----------|------------------|
| **Same function, other callers** | Every caller of the function that holds the bug, and every input they can pass it |
| **Same pattern elsewhere** | Grep for the same expression, check or copy-pasted logic in other files |
| **Sibling entry points** | Other commands, routes, verbs, stages or handlers that do the same job the same way |
| **Other inputs** | Inputs that reach the same faulty path: empty, missing, duplicated, out of order, from another source |
| **Recovery paths combined** | Retries, rollbacks, fallbacks and send-backs that meet this path: does the bug come back when two of them run one after the other? |
| **Mirror operations** | The reverse or paired operation (write and read, open and close, encode and decode) with the same assumption |

Each sibling found gets a test case. A search that finds none says what it searched and why nothing matched. A sibling that turns out to work still keeps its test as a guard.

### Changing an Older Test

When the task changes behaviour an older test pins (a rework from the human's answer, a bug whose wrong result a test asserts), the test case changes that older test rather than adding one beside it: give it `existing_test` with the older test's file and name. Its RED changes the older test to expect the new behaviour, and it fails until GREEN. A new test beside an older one that still asserts the old behaviour can never pass with it.

### Key Principles

1. **One test per behavior** - not one test per permutation
2. **Observable behaviors only** - what it does, not how it works
3. **Consolidate similar cases** - group trivial variations
4. **Start implementing early** - don't over-enumerate upfront
