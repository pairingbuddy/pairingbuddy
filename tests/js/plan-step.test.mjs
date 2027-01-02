// Scenario: plan-step-rule. The pure rule planStep(units, records) in shared-node/plan.mjs decides skip, stop or next
// from the PR line, Legacy: accepted, the checkboxes and the task records. Each of the three stop tests also proves a stop
// blocks skipping ahead, because a later unit with an unchecked task is present and next stays null.
// Never use { skip } here: the JS suite treats skipped tests as failures.
import "./isolated-tmpdir.mjs";
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { parsePlan, planStep, unitStates } from "../../shared-node/plan.mjs";
import { closedUnitsFollowedUp } from "../../shared-node/rework-ledger.mjs";

describe("plan-step-rule", () => {
  test("pr-line-unit-with-every-task-done-skipped", () => {
    const plan = [
      "## Tasks",
      "",
      "### Tracer 1: Skeleton",
      "",
      "#### PR: Published",
      "",
      "PR: https://example.test/pull/1 branch: a",
      "",
      "- [x] **Built there**",
      "",
      "#### PR: Open",
      "",
      "- [ ] **Next task**",
      "",
    ].join("\n");
    const { units } = parsePlan(plan);

    const result = planStep(units, { plan: "docs/plans/p.md", openUnit: null });

    assert.deepEqual(result, { next: { unit: "Open", tracer: "Tracer 1: Skeleton", title: "Next task", body: "" }, stop: null }, "the published unit with nothing left is skipped and the next unit's first unchecked task is next");
  });
  test("legacy-accepted-unit-skipped", () => {
    const plan = [
      "## Tasks",
      "",
      "### Tracer 1: Skeleton",
      "",
      "#### PR: Old",
      "",
      "Legacy: accepted",
      "",
      "- [x] **Finished task**",
      "",
      "#### PR: Next",
      "",
      "- [ ] **Next task**",
      "",
    ].join("\n");
    const { units } = parsePlan(plan);

    const result = planStep(units, { plan: "docs/plans/p.md", openUnit: null });

    assert.deepEqual(result, { next: { unit: "Next", tracer: "Tracer 1: Skeleton", title: "Next task", body: "" }, stop: null }, "a fully checked unit with Legacy: accepted is skipped and the next unit's first unchecked task is next");
  });
  test("fully-checked-with-all-records-stops-unpublished", () => {
    const plan = [
      "## Tasks",
      "",
      "### Tracer 1: Skeleton",
      "",
      "#### PR: Built",
      "",
      "- [x] **First task**",
      "- [x] **Second task**",
      "",
      "#### PR: Later",
      "",
      "- [ ] **Later task**",
      "",
    ].join("\n");
    const { units } = parsePlan(plan);
    const openUnit = { unit: "Built", plan: "docs/plans/p.md", tasks: [{ title: "First task" }, { title: "Second task" }] };

    const result = planStep(units, { plan: "docs/plans/p.md", openUnit });

    assert.deepEqual(result, { next: null, stop: { reason: "unpublished", unit: "Built" } }, "a fully checked unit whose tasks all have records but no PR line stops as unpublished and nothing after it is next");
  });
  // A fully checked unit with no records (done before pb, or ticked by hand) leaves pb nothing to build or publish: it is
  // done, as a unit whose every task the human skipped, and the plan goes on past it with no human asked (Progress rule 0).
  test("fully-checked-without-records-is-done-and-the-plan-goes-on", () => {
    const plan = [
      "## Tasks",
      "",
      "### Tracer 1: Skeleton",
      "",
      "#### PR: Done",
      "",
      "- [x] **Finished task**",
      "",
      "#### PR: Later",
      "",
      "- [ ] **Later task**",
      "",
    ].join("\n");
    const { units } = parsePlan(plan);

    const result = planStep(units, { plan: "docs/plans/p.md", openUnit: null });

    assert.deepEqual(result, { next: { unit: "Later", tracer: "Tracer 1: Skeleton", title: "Later task", body: "" }, stop: null }, "a fully checked unit with no PR line and no Legacy line is done, so the next unit's task is next");
    assert.deepEqual(unitStates(units, { plan: "docs/plans/p.md", openUnit: null }), ["legacy", "open"]);

    const twoTasks = parsePlan(["## Tasks", "", "### Tracer 1: Skeleton", "", "#### PR: Pair", "", "- [x] **One**", "- [x] **Two**", ""].join("\n"));
    const partial = planStep(twoTasks.units, { plan: "docs/plans/p.md", openUnit: { unit: "Pair", plan: "docs/plans/p.md", tasks: [{ title: "One" }] } });

    assert.deepEqual(partial, { next: null, stop: null }, "a record for only one of two checked tasks is no publish, every task needs a record; nothing holds the plan");
  });
  // A ticked box is the plan's declaration that its task is done (Progress rule 1): a box ticked with no record next to an
  // unticked one holds nothing, and the unit's unticked task is the plan's next work, built as any other.
  test("partly-done-hand-ticked-unit-names-its-unticked-task", () => {
    const plan = [
      "## Tasks",
      "",
      "### Tracer 1: Skeleton",
      "",
      "#### PR: Half",
      "",
      "- [x] **One**",
      "- [x] **Two**",
      "- [ ] **Three**",
      "",
      "#### PR: Later",
      "",
      "- [ ] **Later task**",
      "",
    ].join("\n");
    const { units } = parsePlan(plan);
    const openUnit = { unit: "Half", plan: "docs/plans/p.md", tasks: [{ title: "One" }] };

    const result = planStep(units, { plan: "docs/plans/p.md", openUnit });

    assert.deepEqual(result, { next: { unit: "Half", tracer: "Tracer 1: Skeleton", title: "Three", body: "" }, stop: null }, "the unit's unticked task is next, past the box ticked with no record");
    assert.deepEqual(planStep(units, { plan: "docs/plans/p.md", openUnit: null }).next?.title, "Three", "with no unit open too");
  });
  test("partly-done-with-records-next-is-first-unchecked", () => {
    const plan = [
      "## Tasks",
      "",
      "### Tracer 1: Skeleton",
      "",
      "#### PR: Half",
      "",
      "- [x] **One**",
      "- [ ] **Two**",
      "- [ ] **Three**",
      "",
    ].join("\n");
    const { units } = parsePlan(plan);
    const openUnit = { unit: "Half", plan: "docs/plans/p.md", tasks: [{ title: "One" }] };

    const result = planStep(units, { plan: "docs/plans/p.md", openUnit });

    assert.deepEqual(result, { next: { unit: "Half", tracer: "Tracer 1: Skeleton", title: "Two", body: "" }, stop: null }, "a recorded checked task is fine and the first unchecked task is next");
  });
  test("records-only-count-for-matching-unit-and-plan", () => {
    const plan = [
      "## Tasks",
      "",
      "### Tracer 1: Skeleton",
      "",
      "#### PR: Built",
      "",
      "- [x] **First task**",
      "- [x] **Second task**",
      "",
    ].join("\n");
    const { units } = parsePlan(plan);
    const tasks = [{ title: "First task" }, { title: "Second task" }];

    const otherUnit = planStep(units, { plan: "docs/plans/p.md", openUnit: { unit: "Other", plan: "docs/plans/p.md", tasks } });
    const otherPlan = planStep(units, { plan: "docs/plans/p.md", openUnit: { unit: "Built", plan: "docs/plans/other.md", tasks } });
    const samePlanOtherSpelling = planStep(units, { plan: "docs/plans/p.md", openUnit: { unit: "Built", plan: "./docs/plans/p.md", tasks } });

    const nullPlan = planStep(units, { plan: "docs/plans/p.md", openUnit: { unit: "Built", plan: null, tasks } });

    assert.equal(nullPlan.stop, null, "a record with no plan set (as newUnit writes it) does not count and does not throw");
    assert.equal(otherUnit.stop, null, "records of a different unit do not count");
    assert.equal(otherPlan.stop, null, "records of a different plan do not count");
    assert.deepEqual(samePlanOtherSpelling.stop, { reason: "unpublished", unit: "Built" }, "the same plan path written differently still matches, paths compare normalised");
  });
  test("plan-paths-compare-by-their-normalised-spelling", () => {
    const plan = ["## Tasks", "", "### Tracer 1: Skeleton", "", "#### PR: Built", "", "- [x] **First task**", ""].join("\n");
    const { units } = parsePlan(plan);
    const tasks = [{ title: "First task" }];
    const stopFor = (recorded, current) => planStep(units, { plan: current, openUnit: { unit: "Built", plan: recorded, tasks } }).stop;
    const counts = { reason: "unpublished", unit: "Built" };
    const ignored = null;

    assert.deepEqual(stopFor("docs//plans///p.md", "docs/plans/p.md"), counts, "repeated slashes drop");
    assert.deepEqual(stopFor("docs/x/../plans/p.md", "docs/plans/p.md"), counts, "a segment folds with the .. after it");
    assert.deepEqual(stopFor("docs/plans/./p.md", "docs/plans/p.md"), counts, "a . segment drops");
    assert.deepEqual(stopFor("/abs/../plans/p.md", "/plans/p.md"), counts, "a .. above an absolute root drops");
    assert.deepEqual(stopFor("/abs/plans/p.md", "abs/plans/p.md"), ignored, "an absolute path is not its relative spelling");
    assert.deepEqual(stopFor("../p.md", "p.md"), ignored, "a leading .. is kept, so it is not the plan beside it");
    assert.deepEqual(stopFor("../../p.md", "../p.md"), ignored, "two leading .. differ from one");
    assert.deepEqual(stopFor("a/../..", "../x/.."), counts, "a path that folds to nothing above its start keeps the leading ..");
    assert.deepEqual(stopFor("a/..", "."), counts, "a path that folds to nothing reads as .");
  });
  test("unchecked-human-task-stops-with-reason-human", () => {
    const plan = [
      "## Tasks",
      "",
      "### Tracer 1: Skeleton",
      "",
      "#### PR: Needs a person",
      "",
      "- [x] **Task 1: Built by agent**",
      "- [ ] **Task 2: [HUMAN] Create the account**",
      "  1. Open the console.",
      "  2. Create the account and tick this box.",
      "",
      "#### PR: Later",
      "",
      "- [ ] **Later agent task**",
      "",
    ].join("\n");
    const { units } = parsePlan(plan);
    const openUnit = { unit: "Needs a person", plan: "docs/plans/p.md", tasks: [{ title: "Task 1: Built by agent" }] };

    const result = planStep(units, { plan: "docs/plans/p.md", openUnit });

    assert.deepEqual(result, { next: null, stop: { reason: "human", unit: "Needs a person", title: "Task 2: [HUMAN] Create the account", body: "1. Open the console.\n2. Create the account and tick this box." } }, "the unchecked human task stops the plan with its unit, title and body, and the later unit's agent task is not next");
  });
  test("checked-human-task-needs-no-record", () => {
    const plan = [
      "## Tasks",
      "",
      "### Tracer 1: Skeleton",
      "",
      "#### PR: Mixed",
      "",
      "- [x] **Task 1: Built by agent**",
      "- [x] **Task 2: [HUMAN] Create the account**",
      "  1. Open the console.",
      "- [ ] **Task 3: Wire it up**",
      "",
    ].join("\n");
    const { units } = parsePlan(plan);
    const openUnit = { unit: "Mixed", plan: "docs/plans/p.md", tasks: [{ title: "Task 1: Built by agent" }] };

    const result = planStep(units, { plan: "docs/plans/p.md", openUnit });

    assert.deepEqual(result, { next: { unit: "Mixed", tracer: "Tracer 1: Skeleton", title: "Task 3: Wire it up", body: "" }, stop: null }, "a checked human task with no record is not hand-ticked, the unit stays open and the following unchecked task is next");
  });
  test("all-human-fully-checked-unit-reads-legacy", () => {
    const plan = [
      "## Tasks",
      "",
      "### Tracer 1: Skeleton",
      "",
      "#### PR: Only people",
      "",
      "- [x] **Task 1: [HUMAN] Create the account**",
      "- [x] **Task 2: [HUMAN] Add the secret**",
      "",
    ].join("\n");
    const { units } = parsePlan(plan);

    const states = unitStates(units, { plan: "docs/plans/p.md", openUnit: null });

    assert.deepEqual(states, ["legacy"], "an all-human checked unit has no records to show so it reads legacy");
  });
  test("fully-checked-unit-needs-records-only-for-agent-tasks", () => {
    const plan = [
      "## Tasks",
      "",
      "### Tracer 1: Skeleton",
      "",
      "#### PR: Recorded and human",
      "",
      "- [x] **Task 1: Built by agent**",
      "- [x] **Task 2: [HUMAN] Create the account**",
      "",
      "#### PR: Unrecorded agent task",
      "",
      "- [x] **Task 1: Agent task with no record**",
      "- [x] **Task 2: [HUMAN] Add the secret**",
      "",
    ].join("\n");
    const { units } = parsePlan(plan);
    const openUnit = { unit: "Recorded and human", plan: "docs/plans/p.md", tasks: [{ title: "Task 1: Built by agent" }] };

    const states = unitStates(units, { plan: "docs/plans/p.md", openUnit });

    assert.equal(states[0], "unpublished", "a recorded agent task plus a checked human task is unpublished since human tasks need no record");
    assert.equal(states[1], "legacy", "a checked human task never makes a unit unpublished on its own, so an agent task with no record reads legacy");
  });
  test("a-hand-ticked-unit-whose-only-unticked-task-is-human-stops-at-that-task", () => {
    const humanOnly = ["## Tasks", "", "### Tracer 1: Orders", "", "#### PR: Orders", "", "- [x] **Task 1: Built by agent**", "- [x] **Task 2: Ticked by hand**", "- [ ] **Task 3: [HUMAN] Create the account**", "  1. Open the console.", ""].join("\n");
    const openUnit = { unit: "Orders", plan: "docs/plans/p.md", tasks: [{ title: "Task 1: Built by agent" }] };

    const { stop } = planStep(parsePlan(humanOnly).units, { plan: "docs/plans/p.md", openUnit });

    assert.deepEqual(stop, { reason: "human", unit: "Orders", title: "Task 3: [HUMAN] Create the account", body: "1. Open the console." }, "only the human's own task waits");
  });
});

// A unit parked to wait for its approval (or for a decision) holds its records in the parked store, not in the open unit:
// the plan steps past it to the next unit, so the build goes on overnight.
describe("parked-units-are-stepped-past", () => {
  const plan = [
    "## Tasks",
    "",
    "### Tracer 1: Skeleton",
    "",
    "#### PR: Export",
    "",
    "- [x] **Export task**",
    "",
    "#### PR: Import",
    "",
    "- [ ] **Import task**",
    "",
  ].join("\n");

  test("a parked unit is skipped and the next unit's first task is next", () => {
    const { units } = parsePlan(plan);

    const result = planStep(units, { plan: "docs/plans/p.md", openUnit: null, parked: ["Export"] });

    assert.deepEqual(result, { next: { unit: "Import", tracer: "Tracer 1: Skeleton", title: "Import task", body: "" }, stop: null });
  });

  test("the parked unit's state is parked", () => {
    const { units } = parsePlan(plan);

    assert.deepEqual(unitStates(units, { plan: "docs/plans/p.md", openUnit: null, parked: ["Export"] }), ["parked", "open"]);
  });

  test("a parked unit with a task added to it is still stepped past while it is parked", () => {
    const { units } = parsePlan(plan.replace("- [x] **Export task**", "- [x] **Export task**\n\n- [ ] **Rework 1 in Export: more**"));

    const result = planStep(units, { plan: "docs/plans/p.md", openUnit: null, parked: ["Export"] });

    assert.equal(result.next.unit, "Import");
  });
});

// Principle 4: no parked unit blocks the plan, whatever it waits on. A unit that depends on one is next in plan order, and
// opens stacked on the parked unit's last green commit.
test("a unit that depends on a parked unit is next in plan order, whatever the parked unit waits on", () => {
  const { units } = parsePlan([
    "## Tasks", "", "### Tracer 1: Data", "",
    "#### PR: Export", "", "- [x] **Task A**", "",
    "#### PR: Import", "", "Depends on: Export", "", "- [ ] **Task B**", "",
    "#### PR: Report", "", "- [ ] **Task C**", "",
  ].join("\n"));

  assert.equal(planStep(units, { plan: "", openUnit: null, parked: ["Export"] }).next?.title, "Task B");
});

// While a unit is open, pb plan next names only that unit's own next task: a task in another unit (a follow-up earlier in
// the plan) is one pb run open refuses as another unit's, and the open unit's publish run refuses while its own tasks are
// unticked, so naming it left no step that goes on (live: two open units were held on exactly that).
describe("the open unit comes first", () => {
  const plan = [
    "## Tasks", "", "### Tracer 1: Data", "",
    "#### PR: U5", "", "- [x] **Task A**", "",
    "#### PR: U5 follow-up", "", "Depends on: U5", "", "- [ ] **Task F**", "",
    "#### PR: U6", "", "Depends on: U5", "", "- [x] **Task B**", "", "- [ ] **Task C**", "",
  ].join("\n");

  test("an open unit with unticked tasks gets its own next task, not another unit's earlier in the plan", () => {
    const { units } = parsePlan(plan);
    const openUnit = { unit: "U6", plan: "docs/plans/p.md", tasks: [{ title: "Task B" }] };

    const result = planStep(units, { plan: "docs/plans/p.md", openUnit, parked: ["U5"] });

    assert.equal(result.next?.unit, "U6");
    assert.equal(result.next?.title, "Task C");
  });

  test("an open unit whose tasks are all done stops the plan on itself, so its publish is the next step", () => {
    const { units } = parsePlan(plan.replace("- [ ] **Task C**", "- [x] **Task C**"));
    const openUnit = { unit: "U6", plan: "docs/plans/p.md", tasks: [{ title: "Task B" }, { title: "Task C" }] };

    const result = planStep(units, { plan: "docs/plans/p.md", openUnit, parked: ["U5"] });

    assert.equal(result.next, null);
    assert.deepEqual(result.stop, { reason: "unpublished", unit: "U6" });
  });

  test("with no unit open, the plan's first unit with work is next as before", () => {
    const { units } = parsePlan(plan);

    assert.equal(planStep(units, { plan: "docs/plans/p.md", openUnit: null, parked: ["U5"] }).next?.title, "Task F");
  });

  test("an open unit of another plan does not take the step", () => {
    const { units } = parsePlan(plan);
    const openUnit = { unit: "U6", plan: "docs/plans/other.md", tasks: [{ title: "Task B" }] };

    assert.equal(planStep(units, { plan: "docs/plans/p.md", openUnit, parked: ["U5"] }).next?.title, "Task F");
  });

  // A task left to do is work wherever its unit stands (Progress rules 0 and 5): a published unit with one is the plan's next
  // work, taken up on its own branch as a fix on its pull request (pb unit switch), and that fix unit takes no other unit's task.
  test("a published unit's task left to do is the plan's next work, built by a fix unit on its pull request", () => {
    const plan = ["## Tasks", "", "### Tracer 1: Orders", "", "#### PR: Orders", "", "PR: https://example.test/pull/7 branch: orders", "", "- [x] **Task 64**", "", "- [ ] **Task 65**", "", "#### PR: Widget", "", "- [ ] **Task C**", ""].join("\n");
    const { units } = parsePlan(plan);
    const fixing = { unit: "Orders", branch: "orders", fixOf: "https://example.test/pull/7", tasks: [], questions: [] };

    assert.equal(planStep(units, { plan: "p.md", openUnit: null }).next?.title, "Task 65", "no unit open: the published unit's task is next, never skipped");
    assert.equal(planStep(units, { plan: "p.md", openUnit: fixing }).next?.title, "Task 65");
    assert.deepEqual(unitStates(units, { plan: "p.md", openUnit: fixing }), ["open", "open"]);
    const done = parsePlan(plan.replace("- [ ] **Task 65**", "- [x] **Task 65**")).units;
    assert.deepEqual(unitStates(done, { plan: "p.md", openUnit: fixing }), ["published", "open"], "once its tasks are done the unit reads published again");
    assert.equal(planStep(units, { plan: "p.md", openUnit: null, parked: ["Orders"] }).next?.title, "Task C", "a parked fix of it waits, and the plan goes on");
  });

  // A unit whose pull request merged or closed is done as a pull request (Progress rules 0 and 3): no step can take its
  // tasks left on that pull request, so they go to one follow-up unit on the unit's own declared base (the rework limit's
  // follow-up), once, and the picker never names the unit again.
  const ORDERS = ["## Tasks", "", "### Tracer 1: Orders", "", "#### PR: Widget", "", "- [x] **Task 60**", "", "#### PR: Orders", "", "Depends on: Widget", "", "PR: https://example.test/pull/7 branch: orders", "", "- [x] **Task 64**", "", "- [ ] **Task 65**", "  Build the orders list.", "", "#### PR: Later", "", "- [ ] **Task 70**", ""].join("\n");
  for (const state of ["MERGED", "CLOSED"]) {
    test(`a published unit whose pull request is ${state} hands its task left to one follow-up, once`, () => {
      const asked = [];
      const followed = closedUnitsFollowedUp(ORDERS, (pr) => (asked.push(pr), state));

      const { units, problems } = parsePlan(followed);
      assert.deepEqual(problems, []);
      assert.deepEqual(asked, ["https://example.test/pull/7"], "only a published unit with a task left is looked up");
      const followUp = units.find(({ unit }) => unit === "Orders follow-up");
      assert.deepEqual([followUp.dependsOn, followUp.tasks.map(({ title }) => title)], ["Widget", ["Task 65"]], "built on the unit's own declared base");
      assert.deepEqual(unitStates(units, { plan: "p.md", openUnit: null }), ["legacy", "published", "open", "open"]);
      assert.deepEqual(planStep(units, { plan: "p.md", openUnit: null }).next, { unit: "Orders follow-up", tracer: "Tracer 1: Orders", title: "Task 65", body: "Build the orders list." });
      assert.equal(closedUnitsFollowedUp(followed, () => state), followed, "the follow-up owns the task now: no second follow-up");
    });
  }
  test("an open, unknown or task-free published unit keeps its tasks; a follow-up already there takes them", () => {
    for (const state of ["OPEN", null]) assert.equal(closedUnitsFollowedUp(ORDERS, () => state), ORDERS);
    const asked = [];
    closedUnitsFollowedUp(ORDERS.replace("- [ ] **Task 65**", "- [x] **Task 65**"), (pr) => asked.push(pr));
    assert.deepEqual(asked, [], "an old plan's unit with nothing left asks gh nothing");

    const withFollowUp = `${ORDERS}\n#### PR: Orders follow-up\n\n- [ ] **Task 80**\n`;
    const { units, problems } = parsePlan(closedUnitsFollowedUp(withFollowUp, () => "MERGED"));
    assert.deepEqual(problems, []);
    assert.deepEqual(units.find(({ unit }) => unit === "Orders follow-up").tasks.map(({ title }) => title), ["Task 65", "Task 80"]);
  });
});
