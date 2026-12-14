// The RED/GREEN cycle's rules with no repo (shared-node/cycle-rules.mjs): which GREEN a passing RED was covered by, and
// when a test's records no longer hold. pb-red-green.test.mjs keeps the CLI wiring: a covered RED commits and records
// covered with the GREEN before it, and pb tdd state drops stale records.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { CYCLE_STEPS, coveredBy, earliestGreen, staleRecord } from "../../shared-node/cycle-rules.mjs";

const sha = (n) => String(n).repeat(40);
const green = (n) => ({ red: { done: true }, green: { done: true, sha: sha(n) } });

describe("a test an earlier GREEN covered (the rule, with no repo)", () => {
  test("names the earliest GREEN before it when several came first, by where its commit sits in the run", () => {
    const ledger = { commits: [sha(1), sha(2), sha(3)], tests: { perTest: { t2: green(3), t1: green(1), t3: { red: { done: true } } } } };

    assert.deepEqual(earliestGreen(ledger), { test_id: "t1", sha: sha(1) });
  });

  test("a GREEN whose commit is not in the run's commits comes after every one that is", () => {
    const ledger = { commits: [sha(2)], tests: { perTest: { t1: green(9), t2: green(2) } } };

    assert.deepEqual(earliestGreen(ledger), { test_id: "t2", sha: sha(2) });
  });

  test("before any GREEN, a pass proves nothing", () => {
    assert.equal(earliestGreen({ commits: [], tests: { perTest: {} } }), null);
    assert.equal(earliestGreen({ commits: [], tests: {} }), null);
  });

  test("only exit 0 is covered: a code that is neither RED nor a pass is not covered after a GREEN either", () => {
    const ledger = { commits: [sha(1)], tests: { perTest: { t1: green(1) } } };

    assert.deepEqual(coveredBy("red", { exitCode: 0 }, ledger), { test_id: "t1", sha: sha(1) });
    assert.equal(coveredBy("red", { exitCode: 5 }, ledger), null);
    assert.equal(coveredBy("red", { exitCode: 1 }, ledger), null);
    assert.equal(coveredBy("green", { exitCode: 0 }, ledger), null, "only a RED can be covered");
  });
});

describe("a record holds only for the test it was made on (the rule, with no repo)", () => {
  const row = { test_id: "t1", runner_id: "js", test_file: "tests/b.mjs", test_function: "t1" };
  const madeOn = { runner_id: "js", test_file: "tests/a.mjs", test_function: "t1" };
  const noPlaceholder = () => false;

  test("a test with nothing done has nothing to drop", () => {
    assert.equal(staleRecord({ selector: madeOn, red: { done: false } }, row, noPlaceholder), null);
  });

  test("a row that now names another file drops every step, saying where the records were made", () => {
    const stale = staleRecord({ selector: madeOn, red: { done: true }, green: { done: true } }, row, noPlaceholder);

    assert.deepEqual(stale.drop, CYCLE_STEPS);
    assert.match(stale.why, /now names t1 in tests\/b\.mjs, not t1 in tests\/a\.mjs/);
  });

  test("a test covered by existing tests whose file now holds it drops every step", () => {
    const entry = { selector: { ...madeOn, test_file: "tests/b.mjs" }, covered: { done: true, guard: "existing" } };

    const stale = staleRecord(entry, row, () => true);

    assert.deepEqual(stale.drop, CYCLE_STEPS);
    assert.match(stale.why, /tests\/b\.mjs now holds t1/);
    assert.equal(staleRecord(entry, row, noPlaceholder), null, "with the placeholder gone the existing tests still stand");
  });

  test("records made on the row as it stands hold, and a record with no selector is never moved", () => {
    assert.equal(staleRecord({ selector: { ...madeOn, test_file: "tests/b.mjs" }, red: { done: true } }, row, noPlaceholder), null);
    assert.equal(staleRecord({ red: { done: true } }, row, noPlaceholder), null);
  });
});
