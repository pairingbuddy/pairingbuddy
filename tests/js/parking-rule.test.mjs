// The pure rule behind parking: a unit waiting on the human never stops the work while other work exists. The rule picks
// what the session does next from the active unit, the parked units and the plan's next task.
import { test } from "node:test";
import assert from "node:assert/strict";

import { parkingStep } from "../../shared-node/parking.mjs";

const parked = (over) => ({ id: "001-export", unit: "Export", kind: "publish", waiting: true, approved: false, needsWork: false, parent: null, ...over });
const next = (unit, chain = []) => ({ unit, chain });

test("a unit waiting at G:publish is parked when the plan has a next unit", () => {
  assert.deepEqual(parkingStep({ active: { unit: "Export", kind: "publish", waiting: true }, entries: [], planNext: next("Import", ["Export"]) }), { do: "park" });
});

test("a unit waiting at G:publish with nothing else to do is left to the normal wait", () => {
  assert.equal(parkingStep({ active: { unit: "Export", kind: "publish", waiting: true }, entries: [], planNext: null }), null);
});

test("a unit waiting on a decision is parked only when the next unit does not depend on it", () => {
  const active = { unit: "Export", kind: "decision", waiting: true };
  assert.equal(parkingStep({ active, entries: [], planNext: next("Import", ["Export"]) }), null);
  assert.deepEqual(parkingStep({ active, entries: [], planNext: next("Report", []) }), { do: "park" });
});

test("with no unit open, the plan's next unit starts even past units waiting for approval", () => {
  assert.deepEqual(parkingStep({ active: null, entries: [parked()], planNext: next("Import", ["Export"]) }), { do: "plan-next" });
});

test("with no unit open and only waits left, the run waits on the human", () => {
  const entries = [parked(), parked({ id: "002-import", unit: "Import", parent: "Export" })];
  assert.deepEqual(parkingStep({ active: null, entries, planNext: null }), { do: "wait", waiting: ["001-export", "002-import"] });
});

test("an approved parked unit is switched to before the plan's next unit", () => {
  const entries = [parked({ waiting: false, approved: true })];
  assert.deepEqual(parkingStep({ active: null, entries, planNext: next("Import") }), { do: "switch", id: "001-export" });
});

test("a child approved before its parent waits until the parent is published", () => {
  const entries = [parked(), parked({ id: "002-import", unit: "Import", parent: "Export", waiting: false, approved: true })];
  assert.deepEqual(parkingStep({ active: null, entries, planNext: null }), { do: "wait", waiting: ["001-export"] });
});

test("parents publish first: the older approved parent is picked before its approved child", () => {
  const entries = [parked({ waiting: false, approved: true }), parked({ id: "002-import", unit: "Import", parent: "Export", waiting: false, approved: true })];
  assert.deepEqual(parkingStep({ active: null, entries, planNext: null }), { do: "switch", id: "001-export" });
});

test("a parked unit that needs work (a rework, or a parent that moved) is taken up, even while it waits", () => {
  const entries = [parked(), parked({ id: "002-import", unit: "Import", parent: "Export", needsWork: true })];
  assert.deepEqual(parkingStep({ active: null, entries, planNext: next("Report") }), { do: "switch", id: "002-import" });
});

test("a unit at a task boundary switches to an approved parked unit, and to nothing else", () => {
  const active = { unit: "Report", kind: "aside", waiting: false };
  assert.deepEqual(parkingStep({ active, entries: [parked({ waiting: false, approved: true })], planNext: null }), { do: "switch", id: "001-export" });
  assert.equal(parkingStep({ active, entries: [parked({ needsWork: true })], planNext: null }), null);
});

test("a unit set aside, or a parked decision the human answered, is taken up before the plan's next unit", () => {
  const entries = [parked({ kind: "aside", waiting: false }), parked({ id: "002-report", unit: "Report", kind: "decision", waiting: false })];
  assert.deepEqual(parkingStep({ active: null, entries, planNext: next("Other") }), { do: "switch", id: "001-export" });
});

test("the plan's next unit does not start while it depends on a parked unit that is not waiting to publish", () => {
  const entries = [parked({ kind: "decision" })];
  assert.deepEqual(parkingStep({ active: null, entries, planNext: next("Import", ["Export"]) }), { do: "wait", waiting: ["001-export"] });
});

test("a busy active unit is never interrupted", () => {
  assert.equal(parkingStep({ active: { unit: "Report", busy: true }, entries: [parked({ waiting: false, approved: true })], planNext: null }), null);
});

test("an open unit whose own G:publish is approved publishes first: pb never switches away from it", () => {
  const active = { unit: "Export", kind: "aside", waiting: false, approved: true };
  const entries = [parked({ id: "002-import", unit: "Import", waiting: false, approved: true })];
  assert.equal(parkingStep({ active, entries, planNext: null }), null);
});

test("a parked child of the open unit is not taken up: its parent is not published yet", () => {
  const active = { unit: "Export", kind: "aside", waiting: false };
  const entries = [parked({ id: "002-import", unit: "Import", parent: "Export", waiting: false, approved: true })];
  assert.equal(parkingStep({ active, entries, planNext: null }), null);
});

test("an open unit that waits, when other units are already parked and nothing else can go on, joins them in the queue", () => {
  const active = { unit: "Report", kind: "publish", waiting: true };
  assert.deepEqual(parkingStep({ active, entries: [parked()], planNext: null }), { do: "park" });
});

// Finish before starting (live, 2026-12-16: "it is jumping around, starting work on several tracer bullets but not finishing
// anything"): with units parked for the human the plan went on, so unfinished units piled up and nothing merged. A cap on
// unfinished units (open + parked, not yet published or ended) stops a new unit opening; the build finishes one instead.
const waits = (n) => Array.from({ length: n }, (_, i) => parked({ id: `00${i + 1}-u${i + 1}`, unit: `U${i + 1}`, kind: "decision" }));

test("at the cap, no new unit opens: the run waits on the human and says the cap holds new work", () => {
  assert.deepEqual(parkingStep({ active: null, entries: waits(3), planNext: next("New"), cap: 3 }), { do: "wait", waiting: ["001-u1", "002-u2", "003-u3"], capped: { count: 3, cap: 3 } });
});

test("below the cap, the plan's next unit opens as before", () => {
  assert.deepEqual(parkingStep({ active: null, entries: waits(2), planNext: next("New"), cap: 3 }), { do: "plan-next" });
});

test("a cap of 0 turns the cap off", () => {
  assert.deepEqual(parkingStep({ active: null, entries: waits(5), planNext: next("New"), cap: 0 }), { do: "plan-next" });
});

test("a unit only queued for its [HUMAN] task, never opened, is not unfinished work", () => {
  const entries = [...waits(2), parked({ id: "003-later", unit: "Later", kind: "human-task", queued: true })];
  assert.deepEqual(parkingStep({ active: null, entries, planNext: next("New"), cap: 3 }), { do: "plan-next" });
});

test("units over the cap stay as they are: nothing is ended or forced, and no new unit opens until the count drops below it", () => {
  const step = parkingStep({ active: null, entries: waits(5), planNext: next("New"), cap: 3 });
  assert.deepEqual(step, { do: "wait", waiting: ["001-u1", "002-u2", "003-u3", "004-u4", "005-u5"], capped: { count: 5, cap: 3 } });
});

test("at the cap, an unfinished unit pb can move is taken up: an answered one, then one pb set aside for its own failure", () => {
  const answered = [...waits(2), parked({ id: "003-u3", unit: "U3", kind: "decision", waiting: false })];
  assert.deepEqual(parkingStep({ active: null, entries: answered, planNext: next("New"), cap: 3 }), { do: "switch", id: "003-u3" });
  const retry = [...waits(2), parked({ id: "003-u3", unit: "U3", kind: "decision", waiting: false, retryLater: true })];
  assert.deepEqual(parkingStep({ active: null, entries: retry, planNext: next("New"), cap: 3 }), { do: "switch", id: "003-u3" });
});

test("closest to merge first: an answered publish wait, then a mend, then a rework, then any other", () => {
  const other = parked({ id: "001-other", unit: "Other", kind: "decision", waiting: false });
  const rework = parked({ id: "002-rework", unit: "Rework", needsWork: true, work: "rework" });
  const mend = parked({ id: "003-mend", unit: "Mend", needsWork: true, work: "mend" });
  const approved = parked({ id: "004-approved", unit: "Approved", waiting: false, approved: true });
  const pick = (entries) => parkingStep({ active: null, entries, planNext: next("New"), cap: 3 }).id;
  assert.equal(pick([other, rework, mend, approved]), "004-approved");
  assert.equal(pick([other, rework, mend]), "003-mend");
  assert.equal(pick([other, rework]), "002-rework");
  assert.equal(pick([other]), "001-other");
});

test("dependencies first: of two units equally close to merge, the one later units depend on is taken up first", () => {
  const leaf = parked({ id: "001-leaf", unit: "Leaf", kind: "decision", waiting: false });
  const base = parked({ id: "002-base", unit: "Base", kind: "decision", waiting: false, dependents: 2 });
  assert.deepEqual(parkingStep({ active: null, entries: [leaf, base], planNext: null, cap: 3 }), { do: "switch", id: "002-base" });
  const leafMend = parked({ id: "001-leaf", unit: "Leaf", needsWork: true, work: "mend" });
  const baseMend = parked({ id: "002-base", unit: "Base", needsWork: true, work: "mend", dependents: 1 });
  assert.deepEqual(parkingStep({ active: null, entries: [leafMend, baseMend], planNext: null, cap: 3 }), { do: "switch", id: "002-base" });
});

test("an open unit that waits counts toward the cap: at the cap it is not parked just to open a new unit", () => {
  const active = { unit: "Open", kind: "decision", waiting: true };
  assert.equal(parkingStep({ active, entries: [], planNext: next("New"), cap: 1 }), null);
  assert.deepEqual(parkingStep({ active, entries: [], planNext: next("New"), cap: 2 }), { do: "park" });
});
