// The tasks pb numbers and adds to a plan ("Rework N in <unit>: ...", "Mend N in <unit>: ..."): each takes the number after
// the highest one of its kind the unit already has, in the plan (ticked or not), in its record or in the rework ledger, so
// a title never repeats one already there. Every write of plan text checks the plan first and writes nothing when the write
// would leave a problem the plan did not have. A plan that already holds a pb-made repeat (an unticked task that repeats a
// ticked one's title) is renumbered by pb, and the records that name the task by its title follow it.
import "./isolated-tmpdir.mjs";
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { PlanRefused, writePlanText } from "../../shared-node/plan-boxes.mjs";
import { parsePlan } from "../../shared-node/plan.mjs";
import { recordReworkRound } from "../../shared-node/rework-ledger.mjs";
import { knownTaskTitles, nextTaskNumber, renumberPbRepeats, withRenamedTasks } from "../../shared-node/task-numbers.mjs";

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function repo() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "task-numbers-")));
  tempDirs.push(dir);
  git(dir, "init", "-q", "-b", "main");
  mkdirSync(join(dir, ".pairingbuddy", "run"), { recursive: true });
  return dir;
}

const planOf = (...boxes) => ["# Plan", "", "## Tasks", "", "### Tracer 1: Data", "", "#### PR: Export", "", ...boxes.flatMap((box) => [box, "", "  Body.", ""])].join("\n");

describe("the next number of a task pb adds", () => {
  test("is one past the highest of its kind, not one past how many there are", () => {
    assert.equal(nextTaskNumber("Mend", ["Mend 2 in X: resolve the conflicts"]), 3);
    assert.equal(nextTaskNumber("Rework", ["Rework 1 in X: a", "Rework 3 in X: b", "Mend 7 in X: c", "Task A"]), 4);
    assert.equal(nextTaskNumber("Rework", []), 1);
  });

  test("counts the plan's tasks, ticked or not, the unit's done tasks, its settled reworks and the rework ledger's entries", () => {
    const root = repo();
    writeFileSync(join(root, ".pairingbuddy", "run", "rework-ledger.json"), JSON.stringify({ units: { Export: { entries: [{ task: "Rework 4 in Export: from the ledger", kind: "rework", agents: 1, findings: [], sent: [] }] } } }));
    const unit = { unit: "Export", tasks: [{ title: "Rework 2 in Export: done\n\nits body" }], questions: [{ settled: "rework", rework: "Rework 3 in Export: settled" }] };
    const titles = knownTaskTitles(root, unit, ["Rework 1 in Export: in the plan"]);
    assert.equal(nextTaskNumber("Rework", titles), 5);
    assert.ok(titles.includes("Rework 2 in Export: done"), "a done task counts by its title, not its body");
  });
});

describe("a write of plan text", () => {
  test("that would leave a new problem refuses and writes nothing", () => {
    const root = repo();
    const file = join(root, "plan.md");
    const before = planOf("- [x] **Rework 1 in Export: a**");
    writeFileSync(file, before);
    assert.throws(() => writePlanText(file, planOf("- [x] **Rework 1 in Export: a**", "- [ ] **Rework 1 in Export: a**")), (e) => e instanceof PlanRefused && /the plan has format problems, so nothing was written: 2 tasks are titled "Rework 1 in Export: a"/.test(e.message));
    assert.equal(readFileSync(file, "utf8"), before);
  });

  test("that leaves the plan's problems as they were, or fewer, is written", () => {
    const root = repo();
    const file = join(root, "plan.md");
    writeFileSync(file, planOf("- [x] **Rework 1 in Export: a**", "- [ ] **Rework 1 in Export: a**"));
    const fixed = planOf("- [x] **Rework 1 in Export: a**", "- [ ] **Rework 2 in Export: a**");
    writePlanText(file, fixed);
    assert.equal(readFileSync(file, "utf8"), fixed);
  });

  test("a follow-up unit whose name the plan already has is not written, and the ledger opens no follow-up", () => {
    const root = repo();
    const file = join(root, "plan.md");
    const before = [planOf("- [x] **Task A**"), "#### PR: Export follow-up", "", "- [ ] **Task Z**", ""].join("\n");
    writeFileSync(file, before);
    const followUp = { name: "Export follow-up", place: "after", findings: [{ class: "serious", gist: "a gap" }], reason: "the limit" };
    recordReworkRound(root, { unit: "Export", branch: "export", plan: "plan.md" }, { round: { task: "Task A", kind: "build", agents: 1, findings: [], sent: [] }, followUp });
    assert.equal(readFileSync(file, "utf8"), before);
    const ledger = JSON.parse(readFileSync(join(root, ".pairingbuddy", "run", "rework-ledger.json"), "utf8"));
    assert.equal(ledger.units.Export.followUp, undefined);
  });
});

describe("a plan that holds a pb-made repeat", () => {
  test("has the unticked task renumbered past every task of its kind in the unit, the ticked one kept", () => {
    const text = planOf("- [x] **Rework 1 in Export: a**", "- [x] **Rework 2 in Export: b**", "- [ ] **Rework 1 in Export: a**");
    const { text: fixed, renamed } = renumberPbRepeats(text);
    assert.deepEqual(renamed, [{ unit: "Export", from: "Rework 1 in Export: a", to: "Rework 3 in Export: a" }]);
    assert.deepEqual(parsePlan(fixed).problems, []);
    assert.deepEqual(parsePlan(fixed).units[0].tasks.map(({ title, checked }) => [title, checked]), [["Rework 1 in Export: a", true], ["Rework 2 in Export: b", true], ["Rework 3 in Export: a", false]]);
  });

  test("a Mend repeat is renumbered the same way", () => {
    const { renamed } = renumberPbRepeats(planOf("- [ ] **Mend 1 in Export: x**", "- [x] **Mend 1 in Export: x**"));
    assert.deepEqual(renamed, [{ unit: "Export", from: "Mend 1 in Export: x", to: "Mend 2 in Export: x" }]);
  });

  test("a human-made repeat is left for the plan check to refuse", () => {
    for (const text of [planOf("- [ ] **Task B**", "- [x] **Task B**"), planOf("- [ ] **Rework 1 in Export: a**", "- [ ] **Rework 1 in Export: a**")]) {
      const { text: same, renamed } = renumberPbRepeats(text);
      assert.deepEqual(renamed, []);
      assert.equal(same, text);
    }
  });

  test("the unit's settled rework that named the repeat names the renumbered task; the earlier one keeps the ticked task", () => {
    const unit = { unit: "Export", questions: [{ settled: "rework", rework: "Rework 1 in Export: a" }, { settled: "keep" }, { settled: "rework", rework: "Rework 1 in Export: a" }] };
    const next = withRenamedTasks(unit, [{ unit: "Export", from: "Rework 1 in Export: a", to: "Rework 3 in Export: a" }]);
    assert.deepEqual(next.questions.map(({ rework }) => rework), ["Rework 1 in Export: a", undefined, "Rework 3 in Export: a"]);
    assert.equal(withRenamedTasks(unit, [{ unit: "Import", from: "Rework 1 in Export: a", to: "Rework 3 in Export: a" }]), unit, "another unit's rename leaves it as it is");
  });
});
