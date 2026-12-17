// The closed tests of a task run as one batch per runner that takes a list of selectors, and test by test only when the
// batch does not speak for every one of them (shared-node/test-run.mjs closedCheckGroups, batchSpeaksForAll). Pure rules.
import { test } from "node:test";
import assert from "node:assert/strict";

import { batchSpeaksForAll, closedCheckGroups } from "../../shared-node/test-run.mjs";

const PYTEST = { command: "pytest -q", test_directory: "tests", run_args: [], selector_template: ["{test_file}::{test_function}"] };
const NODE = { command: "node --test", test_directory: "tests", run_args: [], selector_template: ["--test-name-pattern=^{test_function}$", "{test_file}"] };
const PAIR = { command: "node mod-test-one.mjs", test_directory: "tests", run_args: [], selector_template: ["{test_file}", "{test_function}"] };
const K_FLAG = { command: "pytest", test_directory: "tests", run_args: [], selector_template: ["-k", "{test_function}"] };
const config = { runners: { py: PYTEST, node: NODE, pair: PAIR, k: K_FLAG } };
const row = (runner_id, test_function, test_file = "tests/a.test") => ({ test_id: test_function, runner_id, test_file, test_function });

const argvsOf = (groups) => groups.map(({ batch, plans }) => ({ batch: batch?.argv ?? null, plans: plans.map(({ argv }) => argv) }));

test("a runner that takes a list of selectors runs its closed tests as one batch, each test's own plan kept for the fallback", () => {
  const groups = closedCheckGroups(config, [row("py", "t1"), row("py", "t2", "tests/b.test")]);

  assert.deepEqual(argvsOf(groups), [{ batch: ["pytest", "-q", "tests/a.test::t1", "tests/b.test::t2"], plans: [["pytest", "-q", "tests/a.test::t1"], ["pytest", "-q", "tests/b.test::t2"]] }]);
});

test("node --test gets every name pattern before its files, each file once", () => {
  const [group] = closedCheckGroups(config, [row("node", "t1"), row("node", "t2"), row("node", "t3", "tests/b.test")]);

  assert.deepEqual(group.batch.argv, ["node", "--test", "--test-name-pattern=^t1$", "--test-name-pattern=^t2$", "--test-name-pattern=^t3$", "tests/a.test", "tests/b.test"]);
});

test("a runner whose selector is a file and a name, or a flag that takes the next word, runs test by test as before", () => {
  for (const id of ["pair", "k"]) {
    const [group] = closedCheckGroups(config, [row(id, "t1"), row(id, "t2")]);

    assert.equal(group.batch, null, id);
    assert.equal(group.plans.length, 2, id);
  }
});

test("one closed test is one run, never a batch of one", () => {
  const [group] = closedCheckGroups(config, [row("py", "t1")]);

  assert.equal(group.batch, null);
  assert.deepEqual(group.plans.map(({ argv }) => argv), [["pytest", "-q", "tests/a.test::t1"]]);
});

test("mixed runners: one group per runner, in the order its first test came, each row in its runner's group", () => {
  const groups = closedCheckGroups(config, [row("py", "t1"), row("pair", "t2"), row("py", "t3"), row("pair", "t4")]);

  assert.deepEqual(groups.map(({ rows }) => rows.map(({ test_id: id }) => id)), [["t1", "t3"], ["t2", "t4"]]);
  assert.deepEqual(groups.map(({ batch }) => batch === null), [false, true]);
});

const run = (over) => ({ exitCode: 0, timedOut: false, excerpt: "", ...over });

test("a green batch speaks for all only when it passed, in time, and ran each test", () => {
  const [py] = closedCheckGroups(config, [row("py", "t1"), row("py", "t2")]);
  const [node] = closedCheckGroups(config, [row("node", "t1"), row("node", "t2")]);

  assert.equal(batchSpeaksForAll(py.batch, run(), py.rows), true);
  assert.equal(batchSpeaksForAll(py.batch, run({ exitCode: 1 }), py.rows), false, "a red batch");
  assert.equal(batchSpeaksForAll(py.batch, run({ timedOut: true }), py.rows), false, "a batch past its limit");
  assert.equal(batchSpeaksForAll(py.batch, run({ cannotRun: "ENOENT" }), py.rows), false, "a batch that could not start");
  assert.equal(batchSpeaksForAll(py.batch, run({ excerpt: "no tests ran in 0.01s" }), py.rows), false, "a batch that ran no test");
  assert.equal(batchSpeaksForAll(node.batch, run({ excerpt: "✔ t1 (1ms)\n✔ t2 (1ms)\n" }), node.rows), true);
  assert.equal(batchSpeaksForAll(node.batch, run({ excerpt: "✔ t1 (1ms)\n" }), node.rows), false, "node passed without running t2");
});
