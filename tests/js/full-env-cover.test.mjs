// A case a full-env test already covers. Live: task end sent a task back to the build for a case whose own note said a
// real full-env test (one that needs a dev database the single-test runs lack) already checks it, and that it only needs
// recording against that test. The final check that ran the test had passed, and the build could never run it, so the
// send-back could not be met. A coverage gap may now name that test and the final check that ran it: task end takes the
// case as covered once that check passed, and leaves it to the human (a doubt at publish) when it did not, never a loop.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { edgeGapStates, namedFullEnvTest, unbuiltEdgeGaps, withFullEnvCover, withUntestedGaps } from "../../shared-node/edge-behaviour.mjs";

const from = { step: "coverage", stage: "code-safety-net", attempt: 1 };
const DB_TEST = { test_file: "tests/orders.db.test.mjs", test_function: "batches stay complete", final_check: "dev-db" };
const coverageGap = (over = {}) => ({ scenario_id: "orders", test_case_id: "widget-batch", description: "covered by the dev-db test, needs only recording", full_env_test: DB_TEST, ...over });
const check = (result, over = {}) => ({ id: "dev-db", result, note: "37 of 37", at: "2026-01-01T00:00:00Z", ...over });

test("a case covered by a full-env test whose final check passed is built by that test, with no send-back", () => {
  const tests = withFullEnvCover(withUntestedGaps({}, [coverageGap()], from), [check("pass")]);

  const [state] = edgeGapStates({ tests, rows: [] });
  assert.equal(state.built, true);
  assert.match(state.by, /tests\/orders\.db\.test\.mjs::batches stay complete/);
  assert.match(state.by, /final check dev-db passed/);
  assert.deepEqual(unbuiltEdgeGaps({ tests, rows: [] }), [], "nothing for the build");
});

test("a case whose full-env test's final check failed, did not run or has no result is a doubt, never a send-back", () => {
  for (const [checks, said] of [[[check("fail")], /final check dev-db failed/], [[check("not run")], /final check dev-db did not run/], [[], /no final check dev-db has a result/]]) {
    const tests = withFullEnvCover(withUntestedGaps({}, [coverageGap()], from), checks);

    assert.deepEqual(unbuiltEdgeGaps({ tests, rows: [] }), [], "no send-back to the build");
    assert.match(tests.edgeGaps[0].doubt, /covered only by the full-env test tests\/orders\.db\.test\.mjs::batches stay complete, which the build's single-test runs cannot run/);
    assert.match(tests.edgeGaps[0].doubt, said);
  }
});

test("the newest result of the check counts, and a gap with no full-env test stays work for the build", () => {
  const tests = withFullEnvCover(withUntestedGaps({}, [coverageGap(), { scenario_id: "orders", test_case_id: "orders-total", description: "no test for the total" }], from), [check("fail"), check("pass")]);

  assert.deepEqual(edgeGapStates({ tests, rows: [] }).map(({ id, built }) => [id, built]), [["widget-batch", true], ["orders-total", false]]);
});

test("a gap filed earlier with no test named takes the full-env test a later coverage check names", () => {
  let tests = withUntestedGaps({}, [coverageGap({ full_env_test: undefined })], from);
  tests = withFullEnvCover(withUntestedGaps(tests, [coverageGap()], from), [check("pass")]);

  assert.equal(tests.edgeGaps.length, 1);
  assert.equal(edgeGapStates({ tests, rows: [] })[0].built, true);
});

test("task end runs the full-env rule on the gaps it folds in, and the coverage return can name the test", () => {
  const cli = readFileSync(new URL("../../cli/pb.mjs", import.meta.url), "utf8");
  assert.match(cli, /withFullEnvCover\(/);
  for (const schema of ["verify-test-coverage-result", "coverage-report"]) {
    const read = JSON.parse(readFileSync(new URL(`../../contracts/schemas/${schema}.schema.json`, import.meta.url), "utf8"));
    const item = read.properties.gaps.items;
    assert.deepEqual(item.properties.full_env_test.required, ["test_file", "test_function", "final_check"], schema);
  }
});

// The coverage agent cannot be trusted to fill full_env_test (live: a gap's own words named the full-env test and the final
// check that ran it green, and task end still sent the case back twice). pb names it itself when the gap's words name a
// test that is in the tree and a final check whose newest result passed.
const TREE = { "tests/orders.db.test.mjs": 'it("batches stay complete", async () => {});\nit("totals add up", async () => {});\n' };
const definedIn = (file, name) => Object.hasOwn(TREE, file) && TREE[file].includes(`it(${JSON.stringify(name)}`);
const wordsGap = (description) => ({ scenario_id: "orders", test_case_id: "widget-batch", description });

test("pb names the full-env test a gap's words name, when it is in the tree and the final check they name passed", () => {
  const gap = wordsGap('covered by "batches stay complete" in tests/orders.db.test.mjs, which final check dev-db runs');

  assert.deepEqual(namedFullEnvTest(gap, { finalChecks: [check("pass")], definedIn }), DB_TEST);
});

test("a final check numbered by its task is found by the id the words use", () => {
  const gap = wordsGap("tests/orders.db.test.mjs 'batches stay complete' passed under dev-db");

  assert.deepEqual(namedFullEnvTest(gap, { finalChecks: [check("pass", { id: "2.dev-db" })], definedIn }), { ...DB_TEST, final_check: "2.dev-db" });
});

test("pb names no full-env test unless the test is in the tree, it is the only one named, and the named check's newest result passed", () => {
  const cases = [
    ['covered by "batches stay complete" in tests/orders.db.test.mjs under dev-db', [check("pass"), check("fail")], "the newest result failed"],
    ['covered by "batches stay complete" in tests/orders.db.test.mjs under dev-db', [], "no result"],
    ['covered by "batches stay complete" in tests/orders.db.test.mjs', [check("pass")], "no check named"],
    ['covered by "numbers never gap" in tests/orders.db.test.mjs under dev-db', [check("pass")], "no such test in the file"],
    ['covered by "batches stay complete" in tests/missing.db.test.mjs under dev-db', [check("pass")], "no such file"],
    ['covered by "batches stay complete" and "totals add up" in tests/orders.db.test.mjs under dev-db', [check("pass")], "two tests named"],
  ];
  for (const [description, finalChecks, why] of cases) assert.equal(namedFullEnvTest(wordsGap(description), { finalChecks, definedIn }), null, why);
});

test("a gap that already names its full-env test keeps it", () => {
  const named = { ...DB_TEST, test_function: "totals add up" };
  const gap = { ...wordsGap('covered by "batches stay complete" in tests/orders.db.test.mjs under dev-db'), full_env_test: named };

  assert.deepEqual(namedFullEnvTest(gap, { finalChecks: [check("pass")], definedIn }), named);
});

test("task end names the full-env test of each coverage gap before it settles them", () => {
  const cli = readFileSync(new URL("../../cli/pb.mjs", import.meta.url), "utf8");
  assert.match(cli, /namedFullEnvTest\(/);
});
