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

// Principle 4: a unit that cannot get fully green never blocks the plan. Its dependants go on, stacked on its last green
// commit (pb unit open), with a doubt saying what they lack.
test("a unit waiting on a decision is parked whenever the plan has a next unit, even one that depends on it", () => {
  const active = { unit: "Export", kind: "decision", waiting: true };
  assert.deepEqual(parkingStep({ active, entries: [], planNext: next("Import", ["Export"]) }), { do: "park" });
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

test("the plan's next unit starts while it depends on a parked unit that is not green", () => {
  const entries = [parked({ kind: "decision" }), parked({ id: "002-other", unit: "Other", kind: "human-task" })];
  assert.deepEqual(parkingStep({ active: null, entries, planNext: next("Import", ["Export", "Other"]) }), { do: "plan-next" });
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

test("closest to merge first: an answered publish wait, then a mend, then a rework, then any other", () => {
  const other = parked({ id: "001-other", unit: "Other", kind: "decision", waiting: false });
  const rework = parked({ id: "002-rework", unit: "Rework", needsWork: true, work: "rework" });
  const mend = parked({ id: "003-mend", unit: "Mend", needsWork: true, work: "mend" });
  const approved = parked({ id: "004-approved", unit: "Approved", waiting: false, approved: true });
  const pick = (entries) => parkingStep({ active: null, entries, planNext: next("New") }).id;
  assert.equal(pick([other, rework, mend, approved]), "004-approved");
  assert.equal(pick([other, rework, mend]), "003-mend");
  assert.equal(pick([other, rework]), "002-rework");
  assert.equal(pick([other]), "001-other");
});

test("dependencies first: of two units equally close to merge, the one later units depend on is taken up first", () => {
  const leaf = parked({ id: "001-leaf", unit: "Leaf", kind: "decision", waiting: false });
  const base = parked({ id: "002-base", unit: "Base", kind: "decision", waiting: false, dependents: 2 });
  assert.deepEqual(parkingStep({ active: null, entries: [leaf, base], planNext: null }), { do: "switch", id: "002-base" });
  const leafMend = parked({ id: "001-leaf", unit: "Leaf", needsWork: true, work: "mend" });
  const baseMend = parked({ id: "002-base", unit: "Base", needsWork: true, work: "mend", dependents: 1 });
  assert.deepEqual(parkingStep({ active: null, entries: [leafMend, baseMend], planNext: null }), { do: "switch", id: "002-base" });
});

// Units held because the unit under them is not published wait on that root: pb takes the root up first, before the plan's
// next unit, so it is retried, rebuilt or settled and goes out, and the units on it can follow (live: four units waited on
// one early unit that nothing routed back to).
test("a root that units stack on is taken up before the plan's next unit, even when pb only settles it", () => {
  const root = parked({ id: "001-root", unit: "Root", kind: "decision", waiting: false, settles: true });
  const child = parked({ id: "002-child", unit: "Child", kind: "decision", parent: "Root", waiting: true });
  assert.deepEqual(parkingStep({ active: null, entries: [root, child], planNext: next("New") }), { do: "switch", id: "001-root" });
});

test("a root retried for pb's own failure is taken up before the plan's next unit", () => {
  const root = parked({ id: "001-root", unit: "Root", kind: "decision", waiting: false, retryLater: true });
  const child = parked({ id: "002-child", unit: "Child", kind: "publish", parent: "Root", waiting: true });
  assert.deepEqual(parkingStep({ active: null, entries: [root, child], planNext: next("New") }), { do: "switch", id: "001-root" });
});

test("of a chain, the topmost unit is the root: one stacked on a parked unit is never taken up for it", () => {
  const top = parked({ id: "001-top", unit: "Top", kind: "decision", waiting: true });
  const middle = parked({ id: "002-middle", unit: "Middle", kind: "decision", parent: "Top", waiting: false, settles: true });
  const leaf = parked({ id: "003-leaf", unit: "Leaf", kind: "decision", parent: "Middle", waiting: true });
  assert.deepEqual(parkingStep({ active: null, entries: [top, middle, leaf], planNext: next("New") }), { do: "plan-next" });
});

test("a unit pb settles goes before the plan's next unit, whether or not units stack on it (progress rule 4)", () => {
  const lone = parked({ id: "001-lone", unit: "Lone", kind: "decision", waiting: false, settles: true });
  assert.deepEqual(parkingStep({ active: null, entries: [lone], planNext: next("New") }), { do: "switch", id: "001-lone" });
});
