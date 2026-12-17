// Scenario: no identical futile rerun. A stage that stopped on pb's own refusal (a check pb made, not an agent's flake)
// fails the same way when nothing that feeds it changed: the same task, HEAD, tree, pb build, config and guidance. pb then
// offers no other attempt (live, 2026-12-17: a Mend's config change "changed nothing", and attempts 2 and 3 ran on the same
// inputs). One pure rule decides it from the stop and the inputs the stage started with; agent failures keep their reruns.
import { test } from "node:test";
import assert from "node:assert/strict";

import { goOnHelps } from "../../shared-node/ask-evidence.mjs";
import { AUTO_CLEARS, autoDecide, isSelfFault, retryOnNewBuild } from "../../shared-node/auto-route.mjs";
import { INPUT_PARTS, PB_REFUSALS, futileRerun } from "../../shared-node/futile-rerun.mjs";
import { parkedWait } from "../../shared-node/parked-view.mjs";
import { STOP_CODES } from "../../shared-node/stop-codes.mjs";

const inputs = { task: "t1", head: "h1", tree: "w1", build: "b1", config: "c1", guidance: "g1" };

test("a pb refusal with every input the same as at the stage's start is a futile rerun, and says so", () => {
  const verdict = futileRerun({ stopRecord: { code: "commit-plan-unusable" }, startedWith: inputs, now: { ...inputs } });

  assert.equal(verdict.futile, true);
  assert.match(verdict.why, /nothing that feeds the stage changed/);
  assert.match(verdict.why, /pb build/);
});

for (const part of INPUT_PARTS) {
  test(`a pb refusal is rerun once its ${part} changed`, () => {
    const verdict = futileRerun({ stopRecord: { code: "commit-plan-unusable" }, startedWith: inputs, now: { ...inputs, [part]: "changed" } });

    assert.equal(verdict.futile, false);
  });
}

test("an agent's failure keeps its reruns whatever changed: only pb's own refusals are futile", () => {
  const agentStops = STOP_CODES.filter((code) => !PB_REFUSALS.includes(code));

  for (const code of agentStops) assert.equal(futileRerun({ stopRecord: { code }, startedWith: inputs, now: inputs }).futile, false, code);
  for (const code of ["tests-red", "step-failed", "relay-unread", "check-failed", "commit-failed", "pb-crash"]) assert.ok(agentStops.includes(code), code);
});

test("every pb refusal is a stop code pb writes", () => {
  for (const code of PB_REFUSALS) assert.ok(STOP_CODES.includes(code), code);
  assert.ok(PB_REFUSALS.includes("commit-plan-unusable") && PB_REFUSALS.includes("missing-artifact"));
});

test("a stage that recorded no inputs at its start (an older run), or an input pb could not read, is never judged futile", () => {
  assert.equal(futileRerun({ stopRecord: { code: "missing-artifact" }, startedWith: undefined, now: inputs }).futile, false);
  assert.equal(futileRerun({ stopRecord: { code: "missing-artifact" }, startedWith: { ...inputs, head: null }, now: { ...inputs, head: null } }).futile, false);
  assert.equal(futileRerun({ stopRecord: null, startedWith: inputs, now: inputs }).futile, false);
});

// ---------- the route: no attempt offered, the human asked with the evidence ----------

const futileHold = { kind: "stop", code: "commit-plan-unusable", futile: true, why: "its run stopped: the config change changed nothing" };

test("under auto a futile stop is never rerun, even with every rerun left: it is set aside for the human", () => {
  const decided = autoDecide({ hold: futileHold, clears: 0, park: null });

  assert.deepEqual(decided, { do: "park", futile: true });
  assert.deepEqual(autoDecide({ hold: { ...futileHold, futile: false }, clears: 0 }), { do: "retry" }, "the same stop with a changed input is rerun");
  assert.ok(AUTO_CLEARS > 1);
});

test("a futile stop is not pb's own failure to retry later on its own: only a new pb build takes it up again", () => {
  assert.equal(isSelfFault(futileHold), false);
  assert.equal(isSelfFault({ ...futileHold, futile: false }), true);
  const entry = { kind: "decision", held: true, futile: { code: "commit-plan-unusable", why: "x" }, pbBuild: "b1" };
  const ledger = { stop: { code: "commit-plan-unusable" }, needsHuman: null };
  assert.equal(retryOnNewBuild(entry, ledger, "b2"), true);
  assert.equal(retryOnNewBuild(entry, ledger, "b1"), false);
});

test("Go on is not offered for a futile stop on the same pb, and is once pb changed", () => {
  const stop = { code: "commit-plan-unusable", reason: "the config change changed nothing" };
  const entry = { kind: "decision", futile: { code: stop.code, why: "nothing that feeds the stage changed" }, pbBuild: "b1" };

  assert.equal(goOnHelps({ entry, stop, build: "b1" }).helps, false);
  assert.equal(goOnHelps({ entry, stop, build: "b2" }).helps, true);
  assert.equal(goOnHelps({ entry: { kind: "decision", pbBuild: "b1" }, stop, build: "b1" }).helps, true, "a pb refusal parked with no futility recorded keeps Go on");
});

test("the parked ask about a futile stop shows the stop and why pb did not rerun it, and offers only guidance", () => {
  const stop = { code: "commit-plan-unusable", reason: "commit-plan-unusable: the config change changed nothing", why: "config change: the config change changed nothing", seq: 3 };
  const entry = { id: "p1", unit: "T12a", kind: "decision", held: true, pbBuild: "b1", futile: { code: stop.code, why: "pb's own check refused it, and nothing that feeds the stage changed since it started" } };

  const wait = parkedWait(entry, { stop, needsHuman: null }, { build: "b1" });

  assert.match(wait.ask, /changed nothing/);
  assert.match(wait.ask, /nothing that feeds the stage changed/);
  assert.deepEqual(wait.options, []);
});

test("a run parked after its stop was cleared shows the stop the park recorded", () => {
  const stop = { code: "commit-plan-unusable", reason: "commit-plan-unusable: the config change changed nothing" };
  const entry = { id: "p1", unit: "T12a", kind: "decision", held: true, pbBuild: "b1", stopRecord: stop };

  const wait = parkedWait(entry, { stop: null, needsHuman: null }, { build: "b1" });

  assert.equal(wait.what, "its run stopped");
  assert.match(wait.ask, /changed nothing/);
});
