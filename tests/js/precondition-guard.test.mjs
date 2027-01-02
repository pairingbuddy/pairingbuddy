// Progress rule 3 (ARCHITECTURE.md): pb never names a step the next command would refuse. Each verb pb status --action can
// name with a refusal on the run's state exposes it as a precondition (shared-node/preconditions.mjs), the verb refuses
// with that same check, and the namer checks it before naming the step: a failing step gives way to the next candidate,
// and with none left the run waits for the human (or, under auto, sets the unit aside) with the refusal as the reason.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

import { firstPassing, stepNamed } from "../../shared-node/preconditions.mjs";
import { planStep, unitTakesProblem } from "../../shared-node/plan.mjs";
import { readRun } from "../../shared-node/next-action.mjs";
import { pbCommand } from "../../shared-node/verbs.mjs";
import { ROOT } from "./cli-repo-fixture.mjs";
import { publishableUnit, publishUnit, statusAction } from "./publishable-unit-fixture.mjs";

describe("the step an action names", () => {
  test("the first pb command it says to run, with its words up to the end of the clause", () => {
    assert.deepEqual(stepNamed(`Parked unit "B" can go on now. Run ${pbCommand("unit switch p-12")}: it sets the open unit aside; then run ${pbCommand("status --action")} and go on.`), { verb: "unit switch", args: ["p-12"] });
    assert.deepEqual(stepNamed(`No run is open: open the publish run with ${pbCommand("run open --kind publish")}`), { verb: "run open", args: ["--kind", "publish"] });
    assert.deepEqual(stepNamed(`Every stage and gate is done. Run ${pbCommand("task end")}.`), { verb: "task end", args: [] });
  });

  test("a verb with no precondition named first is the step, not a later one", () => {
    assert.equal(stepNamed(`Run ${pbCommand("stage fail")} to clear it, then run ${pbCommand("publish")}.`).verb, "stage fail");
  });

  test("an action that names no pb command names no step", () => {
    assert.equal(stepNamed("Wait for the stage's workflow."), null);
    assert.equal(stepNamed(null), null);
  });
});

describe("the first candidate whose step passes its precondition", () => {
  const checks = { publish: () => "the checked-out branch is elsewhere", "task end": () => null };
  const publish = `Run ${pbCommand("publish")}.`;
  const taskEnd = `Run ${pbCommand("task end")}.`;

  test("a failing step gives way to the next candidate", () => {
    assert.deepEqual(firstPassing("/nowhere", [() => publish, () => taskEnd], checks), { action: taskEnd, at: 1, refused: null });
  });

  test("a candidate with nothing to say is passed over", () => {
    assert.deepEqual(firstPassing("/nowhere", [() => null, () => taskEnd], checks), { action: taskEnd, at: 1, refused: null });
  });

  test("with no candidate passing, the first refusal is the reason", () => {
    assert.deepEqual(firstPassing("/nowhere", [() => publish], checks), { action: null, at: -1, refused: { verb: "publish", command: "publish", message: "the checked-out branch is elsewhere" } });
  });

  test("an action that names no step always passes", () => {
    assert.deepEqual(firstPassing("/nowhere", [() => "Wait for the stage."], checks), { action: "Wait for the stage.", at: 0, refused: null });
  });
});

describe("pb status --action never names a publish its precondition refuses", () => {
  test("off the unit branch: the refusal is named before pb publish ever runs, and the verb refuses the same way", () => {
    const unit = publishableUnit();
    const { repo } = unit;
    assert.match(statusAction(repo), new RegExp(`Run \\S+ \\S+ publish\\.`), "on the unit branch status names pb publish");

    execFileSync("git", ["switch", "-q", "-c", "elsewhere"], { cwd: repo.dir });
    const action = statusAction(repo);
    assert.doesNotMatch(action, /Run node \S+ publish\./, `status does not name a publish that would refuse: ${action}`);
    assert.match(action, /would refuse/);
    assert.match(action, /checked-out branch is elsewhere/, `status carries the precondition's own reason: ${action}`);
    assert.equal(readRun(ROOT, repo.dir).humanHolds, true, "with a human, the run waits for them");

    const refused = publishUnit(unit).result;
    assert.notEqual(refused.code, 0);
    assert.match(refused.stderr, /checked-out branch is elsewhere/, "the verb refuses with the same check");

    execFileSync("git", ["switch", "-q", unit.branch], { cwd: repo.dir });
    assert.match(statusAction(repo), /Run node \S+ publish\./, "once the precondition passes, status names pb publish again");
    assert.equal(existsSync(join(repo.dir, ".pairingbuddy", "run", "human-wait.json")), false, "and the views stop saying WAITING");
    assert.equal(readRun(ROOT, repo.dir).humanHolds, false);
  });
});

describe("pb plan next names only a task pb run open takes", () => {
  const units = [
    { unit: "PR: A", tasks: [{ title: "Task 1", checked: false, human: false }] },
    { unit: "PR: B", tasks: [{ title: "Task 2", checked: false, human: false }] },
  ];

  test("an open unit with work left takes its own next task, past an earlier unit's", () => {
    const openUnit = { unit: "PR: B", plan: "plan.md", tasks: [] };
    assert.equal(planStep(units, { plan: "plan.md", openUnit, parked: [] }).next.title, "Task 2");
  });

  test("the check the plan steps by is the refusal pb run open gives", () => {
    assert.equal(unitTakesProblem({ unit: "PR: B", plan: "plan.md", tasks: [] }, "PR: B", "./plan.md"), null);
    assert.equal(unitTakesProblem(null, "PR: A", "plan.md"), null, "with no unit open, pb run open names pb unit open first");
    assert.match(unitTakesProblem({ unit: "PR: B", plan: "plan.md", tasks: [] }, "PR: A", "plan.md"), /the open unit is "PR: B", but the plan's next task is in "PR: A", so no run was opened/);
    assert.match(unitTakesProblem({ unit: "PR: B", plan: "other.md", tasks: [] }, "PR: B", "plan.md"), /is from other\.md, but the plan's next task is from plan\.md/);
    assert.match(unitTakesProblem({ unit: null, tasks: [{ title: "x" }] }, "PR: A", "plan.md"), /already holds a task that is not from a plan/);
    assert.equal(unitTakesProblem({ unit: "PR: B", fixOf: "https://example.test/pull/2", tasks: [] }, "PR: B", "plan.md"), null, "a fix unit on a published unit's pull request keeps no plan, and takes its unit's tasks");
    assert.match(unitTakesProblem({ unit: "PR: B", fixOf: "https://example.test/pull/2", tasks: [] }, "PR: A", "plan.md"), /the open unit is "PR: B"/);
  });
});
