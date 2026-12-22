// Scenario: no identical futile rerun. A stage that stopped, on any code, is not run again while nothing that feeds it
// changed since its last try started: the same task, HEAD, tree, pb build, config and guidance (live, 2026-12-17: a Mend's
// config change "changed nothing", and attempts 2 and 3 ran on the same inputs; 2026-12-19: tests-red from the suite-shrink
// guard, and tries 4 to 6 ran at the same HEAD). One pure rule decides it; any change, an agent's work included, reruns.
import { test } from "node:test";
import assert from "node:assert/strict";

import { goOnHelps } from "../../shared-node/ask-evidence.mjs";
import { STALL_AFTER, autoDecide, isSelfFault, retryOnNewBuild } from "../../shared-node/auto-route.mjs";
import { INPUT_PARTS, futileRerun } from "../../shared-node/futile-rerun.mjs";
import { parkedWait } from "../../shared-node/parked-view.mjs";
import { STOP_CODES } from "../../shared-node/stop-codes.mjs";

const inputs = { task: "t1", head: "h1", tree: "w1", env: "e1", build: "b1", config: "c1", guidance: "g1" };

test("a stop with every input the same as the last failed try is a futile rerun, whatever its code, and says what must change", () => {
  for (const code of STOP_CODES) {
    const verdict = futileRerun({ stopRecord: { code, why: `stage: ${code}` }, startedWith: inputs, now: { ...inputs } });

    assert.equal(verdict.futile, true, code);
    assert.match(verdict.why, new RegExp(`^nothing changed since the last try: stage: ${code}`));
    assert.match(verdict.why, /HEAD/);
    assert.match(verdict.why, /pb build/);
  }
});

for (const part of INPUT_PARTS) {
  test(`a stop is rerun once its ${part} changed, whatever its code`, () => {
    for (const code of STOP_CODES) assert.equal(futileRerun({ stopRecord: { code }, startedWith: inputs, now: { ...inputs, [part]: "changed" } }).futile, false, code);
  });
}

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
  assert.ok(STALL_AFTER > 1);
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
  const entry = { kind: "decision", futile: { code: stop.code, why: "nothing changed since the last try" }, pbBuild: "b1" };

  assert.equal(goOnHelps({ entry, stop, build: "b1" }).helps, false);
  assert.equal(goOnHelps({ entry, stop, build: "b2" }).helps, true);
  assert.equal(goOnHelps({ entry: { kind: "decision", pbBuild: "b1" }, stop, build: "b1" }).helps, true, "a pb refusal parked with no futility recorded keeps Go on");
});

test("the parked ask about a futile stop shows the stop and why pb did not rerun it, and offers only guidance", () => {
  const stop = { code: "commit-plan-unusable", reason: "commit-plan-unusable: the config change changed nothing", why: "config change: the config change changed nothing", seq: 3 };
  const entry = { id: "p1", unit: "T12a", kind: "decision", held: true, pbBuild: "b1", futile: { code: stop.code, why: "nothing changed since the last try: config change: the config change changed nothing" } };

  const wait = parkedWait(entry, { stop, needsHuman: null }, { build: "b1" });

  assert.match(wait.ask, /changed nothing/);
  assert.match(wait.ask, /nothing changed since the last try/);
  assert.deepEqual(wait.options, []);
});

test("a run parked after its stop was cleared shows the stop the park recorded", () => {
  const stop = { code: "commit-plan-unusable", reason: "commit-plan-unusable: the config change changed nothing" };
  const entry = { id: "p1", unit: "T12a", kind: "decision", held: true, pbBuild: "b1", stopRecord: stop };

  const wait = parkedWait(entry, { stop: null, needsHuman: null }, { build: "b1" });

  assert.equal(wait.what, "its run stopped");
  assert.match(wait.ask, /changed nothing/);
});
