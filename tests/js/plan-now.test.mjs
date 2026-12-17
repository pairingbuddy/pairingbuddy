// Scenario plan-now: the PLAN block and the /pb-plan page say what runs now. One pure rule (planNow) gives every unit and
// task row its state: now (▸), waits for you (◆), queued (○) or done (✓). The window anchors on the task running now, the
// open unit's task the GOAL names, even when the plan's first unticked task is in another tracer; with nothing running the
// block says so and names the next task.
import { test } from "node:test";
import assert from "node:assert/strict";

import { nothingRunningLine, planNow, ROW_MARKS } from "../../shared-node/plan-now.mjs";
import { windowRows } from "../../shared-node/plan-window.mjs";

const PR_159 = "https://github.com/example/repo/pull/159";
const task = (title, checked = false) => ({ title, checked, human: title.includes("[HUMAN]"), body: "" });

// The live plan, cut down: T11w was published as PR 159 long ago; T8a is parked, waiting on the human, and still holds the
// plan's first unticked tasks; T8b is queued behind it.
const UNITS = [
  { unit: "T11w Worktrees by default", tracer: "T11w: Worktrees by default — Every unit builds in its own worktree", pr: PR_159, tasks: [task("Task 115a: worktree_root", true), task("Rework 3 in T11w Worktrees by default: retry", true)] },
  { unit: "T8a Requirements and architecture stages", tracer: "T8: Planning — Planning runs as workflow stages", pr: null, tasks: [task("Task 116: brainstorming skill", true), task("Task 117: requirements stage", true), task("Rework 1 in T8a Requirements and architecture stages: What should change"), task("Mend 1 in T8a Requirements and architecture stages: resolve the conflicts")] },
  { unit: "T8b Tracers and sequence stages", tracer: "T8: Planning — Planning runs as workflow stages", pr: null, tasks: [task("Task 120: tracers stage"), task("Task 121: sequence stage")] },
];
const STATES = ["published", "hand-ticked", "open"];
const MEND_2 = "Mend 2 in feat/worktrees-by-default: resolve the conflicts the merge of origin/feature/deterministic-workflows left at 137346b";
// The open unit came from a review of PR 159: it has no plan of its own, and its record names only its branch.
const OPEN = { branch: "feat/worktrees-by-default", base: "feature/deterministic-workflows", tasks: [{ title: "Rework 3j in PR 159 (worktrees by default): hook" }], commits: [] };
const LIVE = { units: UNITS, states: STATES, open: OPEN, openPr: PR_159, building: MEND_2, waiting: ["T8a Requirements and architecture stages"] };

const rowsOf = (unit) => unit.tasks.map(({ title, row, words }) => [row, title, words]);

test("the open unit's task runs now: it is a now row under the open unit's plan unit, not the first unticked task", () => {
  const plan = planNow(LIVE);

  assert.deepEqual(plan.now, { unit: 0, task: 2 }, "the run's task, added after T11w's tasks");
  assert.deepEqual(rowsOf(plan.units[0]).at(-1), ["now", MEND_2, "now"], "the task the GOAL names, said to run now");
  assert.equal(plan.units[0].row, "now", "its unit's row says so too");
  assert.equal(plan.units[0].words, "now");
  assert.equal(plan.open?.unit, "T11w Worktrees by default", "the open unit is found by its pull request");
  assert.deepEqual(rowsOf(plan.units[1]).slice(2).map(([row]) => row), ["queued", "queued"], "the parked unit's unticked tasks wait; none is now");
});

test("a parked unit waiting on the human says so on its row; a unit merely to do is queued, a published one done", () => {
  const plan = planNow(LIVE);

  assert.deepEqual(plan.units.map(({ row, words }) => [row, words]), [["now", "now"], ["waits", "waits for you"], ["queued", "to do"]]);
  assert.deepEqual(ROW_MARKS, { now: "▸", waits: "◆", queued: "○", done: "✓" }, "one fixed-width mark per state");
  assert.equal(planNow({ ...LIVE, building: undefined }).units[0].row, "done", "with nothing running, the published unit reads done");
});

test("a run building a task the plan holds marks that task now, without adding a row", () => {
  const plan = planNow({ ...LIVE, open: { ...OPEN, unit: "T8b Tracers and sequence stages", plan: "docs/plans/p.md" }, openPr: undefined, planPath: "docs/plans/p.md", building: "Task 121: sequence stage" });

  assert.deepEqual(plan.now, { unit: 2, task: 1 });
  assert.equal(plan.units[2].tasks.length, 2, "no row added");
  assert.deepEqual(plan.units[2].tasks.map(({ row }) => row), ["queued", "now"]);
});

test("a run whose unit is in no plan unit gets its own heading, first, so the now row always has one", () => {
  const plan = planNow({ ...LIVE, openPr: undefined });

  assert.equal(plan.units[0].unit, "feat/worktrees-by-default", "headed by the open unit's name");
  assert.deepEqual(plan.now, { unit: 0, task: 0 });
  assert.equal(plan.units.length, UNITS.length + 1);
});

test("a [HUMAN] task the plan stands on waits for you; later ones still need a person", () => {
  const units = [{ unit: "A", tracer: null, pr: null, tasks: [task("Task 1: [HUMAN] Sign the form"), task("Task 2: [HUMAN] Ship it")] }];

  const plan = planNow({ units, states: ["open"] });

  assert.deepEqual(rowsOf(plan.units[0]).map(([row, , words]) => [row, words]), [["waits", "waits for you"], ["queued", "needs a person"]]);
  assert.equal(plan.next, null, "with nothing running, a unit standing on a [HUMAN] task is the human's: pb takes up nothing in it");
});

test("with nothing running, the block says so and names the next task, past the units waiting on the human", () => {
  const plan = planNow({ ...LIVE, building: undefined, open: undefined, openPr: undefined });

  assert.equal(plan.running, false);
  assert.equal(plan.now, null);
  assert.deepEqual(plan.next, { unit: 2, task: 0 }, "T8a waits for you, so T8b's first task is next");
  assert.equal(nothingRunningLine(plan, 80), "nothing running · next: Task 120");
  assert.equal(planNow(LIVE).running, true);
});

test("the nothing-running line keeps to its width, cut with an ellipsis, however narrow", () => {
  const plan = planNow({ ...LIVE, building: undefined });

  assert.equal(nothingRunningLine(plan, 20), "nothing running…", "cut at a word, never ending on its separator");
  assert.equal(nothingRunningLine(plan, 3), "no…");
  assert.equal(nothingRunningLine(plan, 1), "…");
  assert.equal(nothingRunningLine(planNow({ units: [], states: [] }), 80), "nothing running", "nothing left to name");
  assert.equal(nothingRunningLine(planNow(LIVE), 80), null, "no line while a task runs");
});

test("a publish run writing the open unit's pull request makes that unit now", () => {
  const plan = planNow({ ...LIVE, building: undefined, publishing: true });

  assert.equal(plan.units[0].row, "now");
  assert.equal(plan.units[0].words, "writing the pull request");
  assert.equal(plan.running, true);
});

test("the window keeps the now row and its tracer and unit rows first, even when the unit's facts do not fit", () => {
  // tracer, unit, five facts, then 40 ticked tasks and the focus; every task needs the tracer, the unit and the facts.
  const facts = [2, 3, 4, 5, 6];
  const rows = [{ needs: [] }, { needs: [0] }, ...facts.map(() => ({ needs: [0, 1] }))];
  for (let i = 0; i < 41; i++) rows.push({ needs: [0, 1, ...facts], heads: [0, 1], task: { checked: i < 40 }, group: 0 });
  const focus = rows.length - 1;

  const shown = windowRows(rows, { focus, room: 4 });

  assert.ok(shown.length <= 4, `at most the room, got ${shown.length}`);
  const ids = shown.filter((entry) => "row" in entry).map(({ row }) => row);
  assert.deepEqual(ids.slice(0, 2), [0, 1], "the tracer and unit rows lead");
  assert.ok(ids.includes(focus), "the now row is shown");
});

// Finish before starting: while the cap on unfinished units holds, no new unit opens, and the PLAN block says so.
test("with the cap holding new work and nothing running, the first PLAN line says why no new unit opens", () => {
  const units = [{ unit: "T8a", tracer: null, pr: null, tasks: [task("Task 1: a", true), task("Task 2: b")] }, { unit: "T8b", tracer: null, pr: null, tasks: [task("Task 3: c")] }];
  const plan = planNow({ units, states: ["parked", "todo"], waiting: ["T8a"], cap: { count: 3, cap: 3 } });
  assert.equal(plan.next, null, "no new unit is next while the cap holds");
  assert.equal(nothingRunningLine(plan, 0), "nothing running · no new unit: 3 unfinished, cap 3");
  assert.equal(nothingRunningLine(plan, 30), "nothing running · no new…");
  const under = planNow({ units, states: ["parked", "todo"], waiting: ["T8a"], cap: { count: 2, cap: 3 } });
  assert.equal(nothingRunningLine(under, 0), "nothing running · next: Task 3");
});

test("the cap never hides the open unit's own next task", () => {
  const units = [{ unit: "T8b", tracer: null, pr: null, tasks: [task("Task 3: c")] }];
  const plan = planNow({ units, states: ["open"], open: { unit: "T8b", tasks: [] }, cap: { count: 3, cap: 3 } });
  assert.equal(nothingRunningLine(plan, 0), "nothing running · next: Task 3");
});
