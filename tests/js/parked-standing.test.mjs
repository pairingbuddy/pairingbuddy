// What waits for the human is exactly what they must act on now (live, 2026-12-17): two finished pull requests parked for
// their approval showed nowhere, a [HUMAN] task of the last unit asked while most units before it were unfinished, and a
// G:type question the current rules answer on their own stayed asked. Every parked unit either waits on the human
// (parkedWait) or is on a route pb owns and names (parkedRoute), never both and never neither.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

import { parkedAnswers, parkedRoute, parkedWait, settledTypeAsk, stepKey } from "../../shared-node/parked-view.mjs";

const PUBLISH_QUESTION = { question: "Pull request: feat: deny the Agent tool\nThe gate denies every Agent call." };
const publishEntry = (over = {}) => ({ id: "010-t12c2", unit: "T12c2 Agent deny", kind: "publish", head: "abc1234", binding: { headSha: "abc1234" }, question: PUBLISH_QUESTION, ...over });
const ledgerWith = (over = {}) => ({ stop: null, needsHuman: null, gates: {}, ...over });
const approvedBy = (answer, source = "human") => ledgerWith({ gates: { "G:publish": { source, answer } } });

test("a publish park with no G:publish question in its ledger still waits for the human, asked from its own question", () => {
  for (const ledger of [ledgerWith(), null]) {
    const wait = parkedWait(publishEntry(), ledger);

    assert.notEqual(wait, null, `hidden with ledger ${JSON.stringify(ledger)}`);
    assert.match(wait.ask, /The gate denies every Agent call/);
    assert.deepEqual(parkedAnswers(publishEntry(), ledger), ["publish", "keep-local", "rework"]);
    assert.equal(parkedRoute(publishEntry(), ledger), null);
  }
});

test("a publish park the human approved, kept local, or asked to rework is pb's to take up, and named so", () => {
  assert.equal(parkedWait(publishEntry(), approvedBy("approve")), null);
  assert.equal(parkedRoute(publishEntry(), approvedBy("approve")).route, "approved");
  assert.equal(parkedRoute(publishEntry(), approvedBy("keep-local")).route, "approved");
  const reworked = { unit: { questions: [{ ambiguity: "What should change?", answer: "Rework: shorter" }] } };
  assert.equal(parkedWait(publishEntry(), ledgerWith(), reworked), null);
  assert.equal(parkedRoute(publishEntry(), ledgerWith(), reworked).route, "work");
});

test("an approval pb already took the unit up for at this head, and that came back, waits on the human again", () => {
  const spent = publishEntry({ offered: [stepKey("approved", publishEntry(), undefined)] });

  assert.equal(parkedRoute(spent, approvedBy("approve")), null);
  assert.notEqual(parkedWait(spent, approvedBy("approve")), null);
});

const PLAN = (t12Box) => [
  "## Tasks", "",
  "### T12: Docs", "", `- [${t12Box}] **Task 134: docs**`, "",
  "### T13: Check", "", "Depends on: T12: Docs", "", "- [ ] **Task 135: [HUMAN] Check the docs by hand**", "",
  "### T14: Stacks", "", "- [ ] **Task 140: [HUMAN] Pick a stack tool**", "",
].join("\n");
const humanTask = (unit, title) => ({ id: "014-t13", unit, kind: "human-task", branch: null, why: `its first task, "${title}", is a human task` });
// A plain [HUMAN] step that follows its Depends on chain; one that promotes to main waits for every unit (human-step-order.test.mjs).
const T13 = humanTask("T13: Check", "Task 135: [HUMAN] Check the docs by hand");

test("a [HUMAN] task whose unit depends on an unfinished unit is later, not waiting now", () => {
  const context = { planText: PLAN(" ") };

  assert.equal(parkedWait(T13, null, context), null);
  const route = parkedRoute(T13, null, context);
  assert.equal(route.route, "later");
  assert.match(route.why, /waits for T12 before its human step/);
});

test("a dependency done in the plan but still parked, so not merged, keeps the [HUMAN] task later", () => {
  assert.equal(parkedRoute(T13, null, { planText: PLAN("x"), parked: ["T12: Docs"] }).route, "later");
  assert.equal(parkedWait(T13, null, { planText: PLAN("x"), parked: ["T12: Docs"] }), null);
});

test("once its dependencies are done, the [HUMAN] task waits for the human; one with none waits at once", () => {
  assert.notEqual(parkedWait(T13, null, { planText: PLAN("x") }), null);
  assert.notEqual(parkedWait(humanTask("T14: Stacks", "Task 140: [HUMAN] Pick a stack tool"), null, { planText: PLAN(" ") }), null);
});

test("a [HUMAN] task the human ticked waits on nobody: pb takes the unit up", () => {
  const ticked = PLAN("x").replace("- [ ] **Task 135", "- [x] **Task 135");

  assert.equal(parkedWait(T13, null, { planText: ticked }), null);
  assert.equal(parkedRoute(T13, null, { planText: ticked }).route, "ticked");
});

const MEND_TASK = "Mend 2 in T8b: resolve the conflicts the merge of origin/main left at 9e3c948\n\n**Goal:** resolve them.";
const typeAsk = (over = {}) => ({ kind: "code", task: MEND_TASK, taskType: "refactoring", stages: [{ name: "intake", status: "done" }], stage: { name: "intake", status: "done" }, gates: { "G:type": { source: "auto", answer: "approve" } }, needsHuman: { gate: "G:type", reason: "the classifier does not report certain", question: { question: "Is that the right type?" } }, stop: null, ...over });

test("a G:type question the current rules answer is settled in the ledger: the type is set and nothing is asked", () => {
  const settled = settledTypeAsk(typeAsk(), "code_mend");

  assert.equal(settled.needsHuman, null);
  assert.equal(settled.taskType, "code_mend");
  assert.equal(settled.gates["G:type"], undefined, "G:type is judged again on the settled type");
  assert.equal(settledTypeAsk(typeAsk(), "refactoring").needsHuman, null, "a stated type equal to the classified one settles it too");
});

test("a G:type question nothing settles, or a run past intake, stays as it is", () => {
  assert.equal(settledTypeAsk(typeAsk(), null), null);
  assert.equal(settledTypeAsk(typeAsk({ needsHuman: null }), "code_mend"), null);
  assert.equal(settledTypeAsk(typeAsk({ stages: [{ name: "intake", status: "done" }, { name: "scenarios", status: "done" }] }), "code_mend"), null);
});

// The family: every shape a parked entry can take is either a wait the human sees or a route pb owns and names.
const LINE_REFUSAL = { verb: "unit status", message: "the config changed", lines: ["pb human accept"] };
const SHAPES = {
  publish: [
    { entry: publishEntry(), ledgers: [null, ledgerWith(), ledgerWith({ needsHuman: { gate: "G:publish", question: PUBLISH_QUESTION } }), approvedBy("approve"), approvedBy("keep-local"), approvedBy("approve", "auto")] },
    { entry: publishEntry({ offered: [stepKey("approved", publishEntry(), undefined)] }), ledgers: [approvedBy("approve")] },
  ],
  decision: [
    ...[{}, { held: true }, { selfFault: true, autoRetries: 0 }, { selfFault: true, autoRetries: 2 }, { held: true, goOn: true }, { goOn: true }, { held: false, why: "pb handed the human a line only they type" }, { stopRecord: { why: "build: tests not built" } }, { pbBuild: "b1" }, { pbBuild: "b1", held: true }].map((flags) => ({
      entry: { id: "003-t8b", unit: "T8b", kind: "decision", ...flags },
      ledgers: [null, ledgerWith(), ledgerWith({ stop: { code: "step-failed", why: "build: x" } }), ledgerWith({ needsHuman: { gate: "G:type", reason: "unsure", question: { question: "Right type?", options: [{ label: "approve" }] } } })],
      contexts: [{}, { refusal: LINE_REFUSAL }, { build: "b2" }],
    })),
  ],
  "human-task": [
    { entry: T13, ledgers: [null], contexts: [{}, { planText: PLAN(" ") }, { planText: PLAN("x") }, { planText: PLAN("x"), parked: ["T12: Docs"] }, { planText: PLAN("x").replace("- [ ] **Task 135", "- [x] **Task 135") }] },
    { entry: humanTask("T7: Gone", "Task 9: [HUMAN] Old"), ledgers: [null], contexts: [{}, { planText: PLAN(" ") }] },
  ],
  aside: [{ entry: { id: "002-x", unit: "X", kind: "aside" }, ledgers: [null, ledgerWith()] }],
};

for (const [kind, shapes] of Object.entries(SHAPES)) {
  test(`every parked ${kind} shape is a wait for the human or a route pb owns, and never both`, () => {
    for (const { entry, ledgers, contexts = [{}] } of shapes) {
      for (const ledger of ledgers) {
        for (const context of contexts) {
          const wait = parkedWait(entry, ledger, context);
          const route = parkedRoute(entry, ledger, context);
          const shape = JSON.stringify({ entry, ledger, context: Object.keys(context) });

          assert.ok((wait === null) !== (route === null), `${wait === null ? "neither waits nor routed" : "both waits and routed"}: ${shape}`);
          if (route !== null) assert.ok(typeof route.route === "string" && route.why.length > 0, `route not named: ${shape}`);
        }
      }
    }
  });
}
