// The one predicate for "this parked unit can move now" (shared-node/movable.mjs). The cap chooser, the parking rule and
// pb unit switch all read it, so pb never takes a unit up only to set it aside again on the very next status (live,
// 2026-12-17: a unit set aside on a line only the human types, answered with words in place of the line, was named
// "can go on now", switched to, and parked again at once on the same line).
import { test } from "node:test";
import assert from "node:assert/strict";

import { STALL_AFTER, autoDecide, holdFrom } from "../../shared-node/auto-route.mjs";
import { afterSwitch, holdFacts, movableNow, releasedBySwitch, stillHeld } from "../../shared-node/movable.mjs";

const LINE = { verb: "test", message: "type ! pb human accept", lines: ["!pb human accept"] };
const REFUSED = { verb: "task end", message: "the tree is dirty", lines: [] };

test("a unit set aside on a line only the human types can move once the human said go on, and the switch drops the line", () => {
  const state = { entry: { kind: "decision", held: true, goOn: true }, ledger: { stop: null, needsHuman: null }, refusal: LINE };

  assert.equal(movableNow(state), true);
  assert.equal(afterSwitch(state).refusal, null, "the stale line goes, so the run's next status does not park the unit on it");
});

test("a unit held on a line the human has not answered cannot move", () => {
  assert.equal(movableNow({ entry: { kind: "decision", held: true }, ledger: { stop: null, needsHuman: null }, refusal: LINE }), false);
});

test("a gate question still open is no hold any go-on releases", () => {
  const asked = { entry: { kind: "decision", goOn: true }, ledger: { stop: null, needsHuman: { gate: "G:scenarios" } }, refusal: null };

  assert.equal(movableNow(asked), false);
});

test("the human's go-on after their own stop at a gate lifts that stop: the go-on is their answer there", () => {
  const stop = { code: "human-stopped", reason: "the human answered stop at G:type" };
  const stopped = { entry: { kind: "decision", goOn: true }, ledger: { stop, needsHuman: null }, answered: { answer: "stop", gate: "G:type" }, refusal: null };

  assert.equal(movableNow(stopped), true);
  assert.equal(afterSwitch(stopped).answered, undefined);
  assert.equal(movableNow({ ...stopped, entry: { kind: "decision" } }), false, "with no go-on their stop stands");
  assert.equal(movableNow({ ...stopped, entry: { kind: "decision" }, rebuilt: true }), false, "a new pb build never lifts the human's own stop");
});

test("a stop moves only once released: the human's go-on, pb's own retry, or a new pb build", () => {
  const stop = { code: "step-failed", reason: "step-failed" };

  assert.equal(movableNow({ entry: { kind: "decision" }, ledger: { stop, needsHuman: null } }), false);
  assert.equal(movableNow({ entry: { kind: "decision", goOn: true }, ledger: { stop, needsHuman: null } }), true);
  assert.equal(movableNow({ entry: { kind: "decision", selfFault: true, autoRetries: 0 }, ledger: { stop, needsHuman: null } }), true);
  assert.equal(movableNow({ entry: { kind: "decision" }, ledger: { stop, needsHuman: null }, rebuilt: true }), true);
});

test("a unit pb set aside for another one is released by the switch: what it was left holding is cleared, not asked", () => {
  assert.equal(releasedBySwitch({ kind: "aside" }), true);
  assert.equal(movableNow({ entry: { kind: "aside" }, ledger: { stop: null, needsHuman: null }, refusal: LINE, crashed: true }), true);
});

test("the switch clears an unanswered G:publish question, whatever the kind, as gate eval asks it again", () => {
  assert.equal(afterSwitch({ entry: { kind: "aside" }, ledger: { stop: null, needsHuman: { gate: "G:publish" } } }).ledger.needsHuman, null);
});

test("a G:type question on a Mend whose type pb pins is pb's to answer: the switch takes it away", () => {
  const state = { entry: { kind: "decision" }, ledger: { stop: null, needsHuman: { gate: "G:type" } }, typePinned: true };

  assert.equal(movableNow(state), true);
  assert.equal(afterSwitch(state).ledger.needsHuman, null);
  assert.equal(movableNow({ ...state, typePinned: false }), false, "any other G:type question is the human's");
  assert.equal(movableNow({ ...state, ledger: { stop: null, needsHuman: { gate: "G:scenarios" } } }), false, "a pinned type answers G:type only");
});

test("conflicts its tasks could not resolve hold the unit until they are gone from its branch, go-on or not", () => {
  const state = { entry: { kind: "decision", goOn: true }, ledger: { stop: null, needsHuman: { gate: "G:publish" } }, conflictsLeft: true };

  assert.equal(movableNow(state), false, "the switch clears the G:publish question, but the conflicts park it again");
  assert.equal(movableNow({ ...state, conflictsLeft: false }), true);
});

test("stillHeld names why, for the views: held with nothing in the run is pb's own hold", () => {
  assert.match(stillHeld({ entry: { kind: "decision", held: true }, ledger: { stop: null, needsHuman: null } }), /set it aside/);
  assert.equal(stillHeld({ entry: { kind: "decision" }, ledger: { stop: null, needsHuman: null } }), null);
});

// ---------- the round trip, for every parked state ----------
// The run's own check after a switch (shared-node/next-action.mjs): the hold the one failure pattern reads from the run
// as the switch left it. Any hold parks the unit again (a stop's reruns were spent before pb parked it), and a hold pb
// set that the run does not show (the entry's held, with no go-on) keeps it parked.
function parksAgainAfterSwitch(state) {
  const after = afterSwitch(state);
  const hold = holdFrom(holdFacts(after));
  // park-route.mjs parkingFacts: conflicts past their tasks are a decision whatever the run holds.
  if (after.entry.held === true || after.conflictsLeft === true) return true;
  return hold !== null && autoDecide({ hold, clears: STALL_AFTER, park: "park" }).do !== "retry";
}

const STOPS = [null, { code: "step-failed", reason: "step-failed" }, { code: "tests-not-built", reason: "tests-not-built" }, { code: "human-stopped", reason: "human-stopped" }];
const ASKS = [null, { gate: "G:scenarios" }, { gate: "G:publish" }, { gate: "G:type" }];
const ANSWERS = [undefined, { answer: "stop", gate: "G:scenarios" }, { answer: "redo", gate: "G:scenarios" }];
const REFUSALS = [null, LINE, REFUSED];
const ENTRIES = [];
for (const kind of ["decision", "aside"]) {
  for (const goOn of [false, true]) {
    for (const held of [false, true]) {
      for (const selfFault of [false, true]) ENTRIES.push({ kind, goOn, held, selfFault, autoRetries: selfFault ? 0 : undefined });
    }
  }
}

test("for every parked state: the chooser says it can move exactly when the check after the switch does not park it again", () => {
  let states = 0;
  for (const entry of ENTRIES) {
    for (const stop of STOPS) {
      for (const needsHuman of ASKS) {
        for (const answered of ANSWERS) {
          for (const refusal of REFUSALS) {
            for (const crashed of [false, true]) {
              for (const rebuilt of [false, true]) {
                for (const conflictsLeft of [false, true]) {
                  for (const typePinned of [false, true]) {
                    const state = { entry, ledger: { stop, needsHuman }, answered, refusal, crashed, rebuilt, conflictsLeft, typePinned };
                    states += 1;
                    assert.equal(movableNow(state), !parksAgainAfterSwitch(state), JSON.stringify(state));
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  assert.ok(states > 1000, `${states} states`);
});
