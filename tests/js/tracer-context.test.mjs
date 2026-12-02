// Scenario tracer-context: the band and the pane say which tracer bullet the task being built belongs to, before the task.
import { test } from "node:test";
import assert from "node:assert/strict";

import { parsePlan } from "../../shared-node/plan.mjs";
import { causeBeyond, tracerGoal, tracerOf } from "../../shared-node/tracer-context.mjs";

const PLAN = parsePlan(`# Plan

## Tasks

### TB2: Cache the build output (candidate)

- [x] Task 3: Restore the cache
- [ ] Task 4: Save the cache on main

### TB1: Measure the baseline

- [ ] Task 1: Read the run history
`);

test("the-tracer-of-a-task-is-the-tracer-heading-its-unit-sits-under", () => {
  assert.equal(tracerOf(PLAN, "Task 4: Save the cache on main"), "TB2: Cache the build output (candidate)");
  assert.equal(tracerOf(PLAN, "Task 1: Read the run history"), "TB1: Measure the baseline");
});

const TRACER = "TB12: CI stack 4: docker build cost on PRs (candidate)";
const TASK = "Task 32: Fetch dependencies from the lockfile alone";

test("the-goal-line-leads-with-the-task-and-names-the-tracer-id-after-it-when-it-fits", () => {
  assert.equal(tracerGoal(TRACER, TASK, 200), `${TASK} · TB12`);
});

test("short-of-room-the-tracer-tail-is-dropped-first-and-the-task-stays-whole", () => {
  assert.equal(tracerGoal(TRACER, TASK, [...TASK].length + 7), `${TASK} · TB12`);
  assert.equal(tracerGoal(TRACER, TASK, [...TASK].length + 6), TASK);
});

test("with-no-tracer-the-goal-line-is-the-task-alone", () => {
  assert.equal(tracerGoal(null, TASK, 80), TASK);
});

test("a-tracer-heading-with-no-id-is-its-own-tail-after-the-task", () => {
  assert.equal(tracerGoal("Baseline", TASK, 200), `${TASK} · Baseline`);
});

test("a-goal-that-ends-its-sentence-drops-the-full-stop-before-the-tail", () => {
  assert.equal(tracerGoal(TRACER, `${TASK}.`, 200), `${TASK} · TB12`);
});

test("the-stop-detail-leaves-out-the-sentence-the-bar-already-says", () => {
  const why = "build test by test: GREEN for fixture-x was refused 3 times";
  const detail = "GREEN for fixture-x was refused 3 times, so the stage stopped. The last refusal: test fixture-x is not GREEN: exit 1";
  assert.equal(causeBeyond(why, detail), "The last refusal: test fixture-x is not GREEN: exit 1");
  assert.equal(causeBeyond(why, "GREEN for fixture-x was refused 3 times."), "", "a detail that only restates the bar says nothing more");
  assert.equal(causeBeyond(why, "The hook refused the commit."), "The hook refused the commit.", "a detail with something new stays whole");
  assert.equal(causeBeyond(undefined, "The hook refused the commit."), "The hook refused the commit.");
});
