// Where pb routes a test next and whether that step's gate takes it, with no repo (shared-node/cycle-route.mjs). The
// carry-over at an attempt's start, the heals of stale records, pb tdd recheck's reopen and its back-to-RED all leave a
// test in some state; the build routes it by that state, and RED and GREEN gate it by the same facts. Live, build unit
// T14 Task 139 attempt 3: carry-over dropped a RED recorded with no commit and kept its committed GREEN, the build routed
// the test to RED, and the RED gate refused every try ("its GREEN is done") until the task stopped.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { backToRedRecord, carriedRecordOf, cycleRefusal, nextCycleStep, rebuildStop, reopenedRecord, routeConflict } from "../../shared-node/cycle-route.mjs";
import { CYCLE_STEPS, staleRecord } from "../../shared-node/cycle-rules.mjs";

const IN = "1".repeat(40);
const GONE = "2".repeat(40);
const HEAD_BEFORE = "3".repeat(40);
const selector = { runner_id: "node", test_file: "tests/js/a.test.mjs", test_function: "t" };
const facts = ({ testAtHead = true } = {}) => ({ inBranch: (sha) => sha === IN || sha === HEAD_BEFORE, testAtHead: () => testAtHead });

describe("carry-over keeps a test its commits prove (the rule, with no repo)", () => {
  test("a RED with no commit carries over when its GREEN is committed and the test is at HEAD: the live T14 case", () => {
    const entry = { selector, red: { done: true, sha: null, head: HEAD_BEFORE }, green: { done: true, sha: IN } };

    const { record, dropped } = carriedRecordOf(entry, facts());

    assert.deepEqual(record, { selector, red: entry.red, green: entry.green });
    assert.deepEqual(dropped, []);
    assert.equal(nextCycleStep(record), null, "the test is done, so the build routes it nowhere");
  });

  test("with the test gone from HEAD, the RED does not carry over and its GREEN is cleared with it, so RED takes the test", () => {
    const entry = { selector, red: { done: true, sha: null, head: HEAD_BEFORE }, green: { done: true, sha: IN } };

    const { record, dropped, why } = carriedRecordOf(entry, facts({ testAtHead: false }));

    assert.equal(record, null, "nothing of it carries over: it is built again from its RED");
    assert.deepEqual(dropped, ["red", "green"]);
    assert.match(why, /RED record did not carry over to the attempt: it was recorded with no commit/);
    assert.match(why, /GREEN record did not carry over to the attempt: its RED did not, so GREEN cannot stand on it/);
    assert.equal(routeConflict("t", record ?? {}), null);
  });

  test("a RED whose head left the branch does not carry over, even with its GREEN committed", () => {
    const entry = { selector, red: { done: true, sha: null, head: GONE }, green: { done: true, sha: IN } };

    assert.deepEqual(carriedRecordOf(entry, facts()).dropped, ["red", "green"]);
  });

  test("a covered record with no commit still never carries over (Task 115d2)", () => {
    assert.equal(carriedRecordOf({ covered: { done: true, sha: null } }, facts()).record, null);
  });
});

describe("the gate's rules and the route read the same facts", () => {
  test("the RED gate names the carry-over conflict when GREEN is done and RED is not", () => {
    assert.match(cycleRefusal("red", "t", { green: { done: true } }), /carry-over asked for RED, the RED gate says GREEN is done/);
    assert.match(cycleRefusal("red", "t", { red: { done: true }, green: { done: true } }), /test t is finished: its GREEN is done/);
    assert.equal(routeConflict("t", { green: { done: true } }), cycleRefusal("red", "t", { green: { done: true } }));
  });

  test("a cut test is routed nowhere, and its gate refuses it", () => {
    assert.equal(nextCycleStep({}, { cut: true }), null);
    assert.match(cycleRefusal("red", "t", {}, { cut: true }), /was cut/);
  });
});

// Every shape a step can leave one cycle step in: absent, tried and not done, done with no commit, done on a commit in
// the branch, done on a commit gone from it.
const SHAPES = [undefined, { done: false, sha: null }, { done: true, sha: null, head: HEAD_BEFORE }, { done: true, sha: IN, head: IN }, { done: true, sha: GONE, head: GONE }];
const entries = function* () {
  for (const red of SHAPES) for (const green of SHAPES) for (const covered of SHAPES) {
    const entry = { selector };
    if (red) entry.red = red;
    if (green) entry.green = green;
    if (covered) entry.covered = covered;
    yield entry;
  }
};
const withoutSteps = (entry, drop) => Object.fromEntries(Object.entries(entry).filter(([key]) => !drop.includes(key) && !(drop.includes("red") && key === "reopened")));
const moved = { ...selector, test_file: "tests/js/b.test.mjs" };

// Where each of pb's passes can leave a test, from any record: open, red, green, covered (already passed), reopened, sent
// back to RED, skipped (its record as it stood), cut, renamed (its row moved: staleRecord drops its records).
const PASSES = {
  "as recorded (open, red, green, covered, skipped)": (entry) => entry,
  "carried over, test at HEAD": (entry) => carriedRecordOf(entry, facts()).record ?? {},
  "carried over, test not at HEAD": (entry) => carriedRecordOf(entry, facts({ testAtHead: false })).record ?? {},
  "reopened by recheck": (entry) => reopenedRecord(entry, { stage: "code-tdd", attempt: 2, seq: 9 }),
  "back to RED by recheck": (entry) => backToRedRecord(entry),
  "renamed (row moved)": (entry) => withoutSteps(entry, staleRecord(entry, moved, () => false)?.drop ?? []),
};
// A record pb's own steps could never write: GREEN only lands on a RED (or a covered pass), so the as-recorded pass skips it.
const writable = ({ red, green, covered }) => !(green?.done && !red?.done && !covered?.done);

describe("no state pb leaves a test in routes it to a step that refuses it (every combination)", () => {
  for (const [pass, apply] of Object.entries(PASSES)) {
    test(pass, () => {
      for (const entry of entries()) {
        if (pass.startsWith("as recorded") && !writable(entry)) continue;
        const after = apply(entry);
        assert.equal(routeConflict("t", after), null, `${JSON.stringify(entry)} -> ${JSON.stringify(after)}`);
        assert.equal(routeConflict("t", after, { cut: true }), null, "a cut test goes nowhere");
      }
    });
  }

  test("every combination is covered", () => {
    assert.equal([...entries()].length, SHAPES.length ** CYCLE_STEPS.length);
  });
});

describe("the stop when a test is still not built names a route conflict, never only tests-not-built", () => {
  test("a test the route sends to a step its gate refuses is named with the conflict", () => {
    const stop = rebuildStop(["t1", "t2"], { t1: { green: { done: true } }, t2: { red: { done: true } } });

    assert.equal(stop.why, "carry-over asked for RED, the RED gate says GREEN is done");
    assert.match(stop.detail, /test t1: carry-over asked for RED, the RED gate says GREEN is done/);
    assert.match(stop.detail, /\(t1, t2\)/);
  });

  test("with no conflict, the stop says the tests are not built", () => {
    const stop = rebuildStop(["t2"], { t2: { red: { done: true } } });

    assert.equal(stop.why, "tests not built");
    assert.doesNotMatch(stop.detail, /carry-over/);
  });
});
