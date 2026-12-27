// A rework's items go each to the route that can do them. Live: a rework listed behaviour fixes beside items that need no
// failing test (renames, doc comments, duplicate tests removed, cases moved into a shared contract). It ran as one bug fix:
// the safety net's fixer tried the structural items, was refused as new behaviour, and they became gaps for the build,
// which only adds tests. The safety net sent them back to it three times and the unit was parked. Now pb splits a
// rework's items into behaviour (the build, test first) and structure (the refactor route), each kind runs and is checked
// on its own route, and a structural gap is never handed or sent back to the build. Which kind an item is, is declared by
// whoever wrote it (a lens finding's `changes`, a step's `new_structure`), never told from its words: an item with no
// declaration is behaviour, the route that writes a failing test first.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { edgeGapStates, pendingEdgeGaps, structureGaps, unbuiltEdgeGaps, withEdgeGaps } from "../../shared-node/edge-behaviour.mjs";
import { addQuestions, pendingRework, reworkParts } from "../../shared-node/questions.mjs";
import { statedType } from "../../shared-node/stated-type.mjs";
import { settleQuestionInUnit } from "../../shared-node/unit-files.mjs";
import { doneConditionsOf } from "../../shared-node/done-conditions.mjs";
import { deferredAtGate, fileHash } from "../../shared-node/gates.mjs";
import { loadStages } from "../../shared-node/stages.mjs";
import { makeLedger } from "./workflow-fixture.mjs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");

const BEHAVIOUR = [
  "Cancelling a draft order cancels the paid order too (src/orders/cancel.ts:35)",
  "The export of an empty list is untested (src/export/export.ts:10)",
  "Saving a draft can be recorded as a correction (src/store/repo.ts:202)",
];
const STRUCTURE = [
  "Test named as a refusal asserts success (src/orders/orders.test.ts:764-787)",
  "Export test name says it is about an import (src/export/export.test.ts:241)",
  "New order test file repeats existing tests (src/orders/orders.integration.test.ts:72-231)",
  "The late-save case is tested twice over (src/orders/orders.test.ts:1190)",
  "The runbook still says a second order is always refused (RUNBOOK.md:251-300)",
  "updated the comments and the module list checks",
  "ran the shared cases from one shared contract on both stores",
  "Retry test loops over eight attempts (src/retry/retry.test.ts:157-181)",
];

test("a rework's items split by what their findings declare: structure when declared, behaviour otherwise, each in its order", () => {
  const parts = reworkParts({ findings: [BEHAVIOUR[0], STRUCTURE[0], BEHAVIOUR[1], STRUCTURE[1]], structureFindings: [STRUCTURE[0], STRUCTURE[1]] });

  assert.deepEqual(parts, [{ kind: "behaviour", items: [BEHAVIOUR[0], BEHAVIOUR[1]] }, { kind: "structure", items: [STRUCTURE[0], STRUCTURE[1]] }]);
});

test("an item nobody declared is behaviour, whatever its words say: pb never tells a kind from wording", () => {
  assert.deepEqual(reworkParts({ findings: STRUCTURE }), [{ kind: null, items: STRUCTURE }]);
});

test("a doubt's declared structural findings are kept on its question, only those it lists", () => {
  const doubt = { step: "the final review", ambiguity: "Rework?", findings: [BEHAVIOUR[0], STRUCTURE[0]], structureFindings: [STRUCTURE[0], "not one of its findings"] };

  const unit = addQuestions({ questions: [] }, { gate: "G:task-end", task: "Task A", doubts: [doubt] });

  assert.deepEqual(unit.questions[0].structureFindings, [STRUCTURE[0]]);
});

// ---------- a structural gap never goes to the build ----------

test("a structural gap is the refactor route's: never unbuilt for the build, handed or sent back to it", () => {
  let tests = withEdgeGaps({}, ["removed duplicate tests"], { stage: "code-safety-net", attempt: 1, step: "fix" }, "edge", { kind: "structure" });
  tests = withEdgeGaps(tests, ["A cancelled order is never charged"], { stage: "code-safety-net", attempt: 1, step: "fix" });
  const facts = { tests, rows: [] };

  const states = edgeGapStates(facts);

  assert.deepEqual(states.map(({ id, built, route }) => [id, built, route ?? null]), [["edge-1", false, "refactor"], ["edge-2", false, null]]);
  assert.deepEqual(unbuiltEdgeGaps(facts).map(({ id }) => id), ["edge-2"]);
  assert.deepEqual(pendingEdgeGaps(facts).map(({ id }) => id), ["edge-2"]);
  assert.deepEqual(structureGaps(facts).map(({ id }) => id), ["edge-1"]);
});

test("an acceptance gap is never read as structure, whatever its excerpt says", () => {
  const tests = withEdgeGaps({}, ["the acceptance check `make check` fails: duplicate test names found"], { stage: "code-tdd", attempt: 1, step: "acceptance", command: "make check" }, "acceptance");

  assert.deepEqual(structureGaps({ tests, rows: [] }), []);
});

test("under auto, the task's end hands a structural gap on as rework, the route that can make it", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pb-structure-end-")));
  mkdirSync(join(root, ".pairingbuddy", "run", "task", "artifacts"), { recursive: true });
  writeFileSync(join(root, ".pairingbuddy", "test-config.json"), '{"runners":{}}\n');
  const tests = withEdgeGaps({}, ["removed duplicate tests"], { stage: "code-safety-net", attempt: 1, step: "fix" }, "edge", { kind: "structure" });
  const ledger = { ...makeLedger(), taskType: "bug_fix", task: "Rework 1 in Orders: fix them", policy: { mode: "auto", source: "test" }, configHash: fileHash(join(root, ".pairingbuddy", "test-config.json")), tests };

  const aside = deferredAtGate(loadStages(ROOT), ledger, { name: "G:task-end", class: "continue" }, root, { questions: [] });

  const item = aside.items.find(({ findings }) => (findings ?? []).some((finding) => /removed duplicate tests/.test(finding)));
  assert.ok(item, JSON.stringify(aside.items));
  assert.ok((item.structureFindings ?? []).some((finding) => /removed duplicate tests/.test(finding)), "the rework knows the gap is structure");
});

// ---------- a rework splits into a task per route ----------

const PLAN = ["# Plan", "", "## Tasks", "", "### Tracer 1: Orders", "", "#### PR: Orders", "", "- [x] **Task A**", "", "  Add the orders.", ""].join("\n");

function unitRoot(questions) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pb-rework-routes-")));
  mkdirSync(join(root, ".pairingbuddy", "run"), { recursive: true });
  writeFileSync(join(root, ".pairingbuddy", "plan.md"), PLAN);
  writeFileSync(join(root, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "Orders", plan: ".pairingbuddy/plan.md", branch: "orders", tasks: [{ title: "Task A" }], commits: [], questions }));
  return root;
}

// The question a task's end leaves: its findings, those its reviewers declared structure among them.
const reworkQuestion = (findings) => ({
  gate: "G:task-end", task: "Task A", step: "the final review", answeredBy: "pb", answeredAt: "2026-12-12T10:00:00.000Z",
  ambiguity: `Task A left ${findings.length} problems to rework: ${findings.join("; ")}. Should they be reworked?`,
  findings, structureFindings: findings.filter((finding) => STRUCTURE.includes(finding)), options: ["Rework them in this unit", "Leave them as they are"], act: { answer: "Rework them in this unit", does: "rework" }, answer: "Rework them in this unit",
});

const TYPES = ["bug_fix", "new_feature", "refactoring", "config_change"];
const planTasks = (root) => readFileSync(join(root, ".pairingbuddy", "plan.md"), "utf8").split(/^- \[ \] /m).slice(1);

test("a rework with both kinds becomes two tasks: the behaviour items as a bug fix, then the structural items as a refactoring", () => {
  const root = unitRoot([reworkQuestion([BEHAVIOUR[0], STRUCTURE[0], STRUCTURE[4]])]);

  const settled = settleQuestionInUnit(root, 1, "rework");

  const [first, second] = planTasks(root);
  assert.equal(planTasks(root).length, 2);
  assert.match(settled.task, /^Rework 1 in Orders/);
  assert.match(first, /^\*\*Rework 1 in Orders/);
  assert.match(second, /^\*\*Rework 2 in Orders/);
  assert.equal(statedType(first, TYPES), "bug_fix");
  assert.equal(statedType(second, TYPES), "refactoring");
  assert.ok(first.includes(BEHAVIOUR[0]) && second.includes(STRUCTURE[0]) && second.includes(STRUCTURE[4]));
  assert.match(first, /Rework 2 in Orders/, "the behaviour task says the structural items are the other task's");
  assert.match(doneConditionsOf(first).join("\n"), /this task's items/i, "its done condition is its own items, not the whole answer");
  const unit = JSON.parse(readFileSync(join(root, ".pairingbuddy", "run", "unit.json"), "utf8"));
  assert.match(unit.questions[0].reworkAlso, /^Rework 2 in Orders/);
});

test("a rework of structural items only is one refactoring task", () => {
  const root = unitRoot([reworkQuestion([STRUCTURE[0], STRUCTURE[2]])]);

  settleQuestionInUnit(root, 1, "rework");

  assert.equal(planTasks(root).length, 1);
  assert.equal(statedType(planTasks(root)[0], TYPES), "refactoring");
});

test("a rework of behaviour items only is one task as before, with no type of pb's own", () => {
  const root = unitRoot([reworkQuestion([BEHAVIOUR[0], BEHAVIOUR[1]])]);

  settleQuestionInUnit(root, 1, "rework");

  assert.equal(planTasks(root).length, 1);
  assert.equal(statedType(planTasks(root)[0], TYPES), null);
});

test("with no plan, a split rework runs its behaviour task first, then its structural task", () => {
  const question = { ...reworkQuestion([BEHAVIOUR[0], STRUCTURE[0]]), settled: "rework", rework: "Rework 1 in Orders: a", reworkAlso: "Rework 2 in Orders: a" };

  const first = pendingRework({ tasks: [], questions: [question] });
  const second = pendingRework({ tasks: [{ title: "Rework 1 in Orders: a" }], questions: [question] });
  const none = pendingRework({ tasks: [{ title: "Rework 1 in Orders: a" }, { title: "Rework 2 in Orders: a" }], questions: [question] });

  assert.equal(first.description, "Rework 1 in Orders: a");
  assert.equal(statedType(first.context, TYPES), "bug_fix");
  assert.equal(second.description, "Rework 2 in Orders: a");
  assert.equal(statedType(second.context, TYPES), "refactoring");
  assert.equal(none, null);
});
