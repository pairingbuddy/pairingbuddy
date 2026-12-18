// A parked unit is offered again once per cause, never right after it came back parked for the same one. Live,
// 2026-12-17: unit 008's Mend had nothing to change, its config step "changed nothing" on attempt after attempt, and each
// time pb parked it, pb status --action at once offered pb unit switch 008 again ("tries it once more"). The family: every
// route that offers a parked unit again (its own failure, a new pb build, a new base, a mend or rework, its approval) is
// made once per cause, recorded on the unit (entry.offered), so status can never cycle on a unit that comes back the same.
import { test } from "node:test";
import assert from "node:assert/strict";

import { AUTO_RETRIES, baseCause, buildCause, failureCause, offeredFor, retryLater, retryOnNewBase, retryOnNewBuild } from "../../shared-node/auto-route.mjs";
import { parkingStep } from "../../shared-node/parking.mjs";

const own = { kind: "decision", held: true, selfFault: true, autoRetries: 0, failureKey: "stop:code-config:check-failed", failure: "its run stopped: the config change changed nothing: the words differ each try", pbBuild: "b1", baseTip: "t1" };
const stopped = { stop: { code: "check-failed" }, needsHuman: null };

test("pb's own failure is offered again once per kind of failure, whatever words its agent gave", () => {
  assert.equal(retryLater(own), true);
  const back = { ...own, autoRetries: 1, failure: "its run stopped: the config change changed nothing: other words", offered: [failureCause(own)] };
  assert.equal(failureCause(back), failureCause(own), "the cause is the failure's kind, not its words");
  assert.equal(retryLater(back), false, "parked again for the same failure: no offer");
  assert.equal(retryLater({ ...back, failureKey: "crash:pb task end" }), true, "a new failure is a new cause");
  assert.equal(retryLater({ ...own, autoRetries: AUTO_RETRIES }), false, "the cap still bounds them all");
});

test("a new pb build is a cause once: the same build already offered is none", () => {
  assert.equal(retryOnNewBuild(own, stopped, "b2"), true);
  assert.equal(retryOnNewBuild({ ...own, offered: [buildCause("b2")] }, stopped, "b2"), false);
  assert.equal(retryOnNewBuild(own, stopped, "b1"), false, "parked on this build: no cause");
});

test("a new base is a cause once, only when its change touches the unit's files", () => {
  assert.equal(retryOnNewBase(own, stopped, { tip: "t2", touched: true }), true);
  assert.equal(retryOnNewBase(own, stopped, { tip: "t2", touched: false }), false, "a base change elsewhere changes nothing the unit runs on");
  assert.equal(retryOnNewBase(own, stopped, { tip: "t1", touched: true }), false, "parked on this base: no cause");
  assert.equal(retryOnNewBase({ ...own, offered: [baseCause("t2")] }, stopped, { tip: "t2", touched: true }), false);
  assert.equal(retryOnNewBase({ ...own, baseTip: undefined }, stopped, { tip: "t2", touched: true }), false, "an entry that kept no base has no base cause");
  assert.equal(retryOnNewBase(own, { stop: null, needsHuman: { gate: "G:type" } }, { tip: "t2", touched: true }), false, "a gate's question is the human's");
  assert.equal(offeredFor({ offered: ["base:t2"] }, "base:t2"), true);
});

// Live, 2026-12-18: the base took a merge every few minutes, each touching files most units change (cli/pb.mjs,
// CHANGELOG.md), so each new tip was a new cause and units 012, 015 and 016 came back for another round of failing
// checks on every merge. The base's tip is a moving ref: once a unit was taken up for a moved base, the next move is none.
test("a base that keeps moving takes a unit up once: its next tip is no new cause", () => {
  const retried = { ...own, baseTip: "t2", offered: [baseCause("t2")] };
  assert.equal(retryOnNewBase(retried, stopped, { tip: "t3", touched: true }), false);
  assert.equal(retryOnNewBase(retried, stopped, { tip: "t2", touched: true }), false, "the same tip again: no cause");
});

// The same facts give no retry, route by route: a unit parked again on what it was retried on comes back for nothing.
test("the same facts give no retry on any route that takes a parked unit up again", () => {
  const onB2 = { ...own, pbBuild: "b2", offered: [buildCause("b2")] };
  assert.equal(retryOnNewBuild(onB2, stopped, "b2"), false, "retried on b2 and parked on b2: not a new build");
  assert.equal(retryOnNewBuild({ ...onB2, pbBuild: "b1" }, stopped, "b2"), false, "parked again with its old build kept: b2 was offered already");
  assert.equal(retryOnNewBuild(onB2, stopped, "b3"), true, "a build it never ran on is a real change");
  assert.equal(retryLater({ ...own, autoRetries: 1, offered: [failureCause(own)] }), false, "the same kind of failure again");
});

test("a parked unit no cause moves waits on the human: status names no switch for it", () => {
  const entries = [{ id: "008-mend", unit: "T12a", kind: "decision", waiting: true, retryLater: false, rebuilt: false, approved: false, needsWork: false, parent: null }];
  assert.deepEqual(parkingStep({ active: null, entries, planNext: null }), { do: "wait", waiting: ["008-mend"] });
});
