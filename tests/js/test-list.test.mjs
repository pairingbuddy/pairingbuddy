// The test list the pane, the band and the report count against (shared-node/test-list.mjs): the planned list as pb runs it
// (every declared rename and split applied, the cut tests off), so the total ("of M") shows in every kind of run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { testListOf } from "../../shared-node/test-list.mjs";
import { codeRunOf } from "../../shared-node/end-state.mjs";

const passed = { red: { done: true }, green: { passed: true } };
const covered = { covered: { done: true } };
const recordsOf = (ids, record = passed) => Object.fromEntries(ids.map((id) => [id, record]));
const LISTED = ["sums-two-lines", "empty-is-zero", "rounds-half-up", "rejects-negative"];

// Each kind of run, as the ledger's tests block and the test list it reads. Every one knows its total.
const RUN_KINDS = [
  { kind: "a plan task", listed: LISTED, tests: { perTest: recordsOf(LISTED.slice(0, 2)) }, total: 4 },
  { kind: "a task with no plan", listed: LISTED, tests: { perTest: recordsOf(LISTED.slice(0, 1)) }, total: 4 },
  { kind: "a run with covered tests", listed: LISTED, tests: { perTest: { ...recordsOf(LISTED.slice(0, 2)), [LISTED[2]]: covered } }, total: 4 },
  { kind: "a rework attempt that carried records over", listed: LISTED, tests: { perTest: recordsOf(LISTED) }, total: 4 },
  { kind: "a run a refactor renamed a test in", listed: LISTED, tests: { perTest: recordsOf(LISTED.slice(0, 2)), renamed: { "empty-is-zero": [{ test_function: "test_empty_cart_totals_zero" }] } }, total: 4 },
  {
    kind: "a run a refactor split a test in three",
    listed: LISTED,
    tests: { perTest: recordsOf(["sums-two-lines", "sums-two-lines-2", "sums-two-lines-3", "empty-is-zero"]), renamed: { "sums-two-lines": [{ test_function: "a" }, { test_function: "b" }, { test_function: "c" }] } },
    total: 6,
  },
  { kind: "a run the human cut a test from", listed: LISTED, tests: { perTest: recordsOf(LISTED.slice(0, 1)), cut: [{ id: "rejects-negative" }] }, total: 3 },
  {
    kind: "a run whose list is pb's own view, the split already in it",
    listed: ["sums-two-lines", "sums-two-lines-2", ...LISTED.slice(1)],
    tests: { perTest: recordsOf(["sums-two-lines-2"]), renamed: { "sums-two-lines": [{ test_function: "a" }, { test_function: "b" }] } },
    total: 5,
  },
  { kind: "a run no test has started in", listed: LISTED, tests: {}, total: 4 },
];

for (const { kind, listed, tests, total } of RUN_KINDS) {
  test(`the-total-is-known-in-${kind.replaceAll(/[ ,']/g, "-")}`, () => {
    const list = testListOf(listed, tests);

    assert.equal(list.complete, true, `${kind}: the list holds every test seen, so the total is claimed`);
    assert.equal(list.tests.length, total, `${kind}: the total counts each test pb runs once`);
    for (const id of Object.keys(tests.perTest ?? {})) assert.ok(list.tests.includes(id), `${kind}: ${id} is on the list`);
  });
}

test("a-split-test-keeps-its-place-its-new-ids-right-after-it", () => {
  const { tests } = testListOf(["a", "b"], { perTest: recordsOf(["a-2"]), renamed: { a: [{ test_function: "x" }, { test_function: "y" }] } });

  assert.deepEqual(tests, ["a", "a-2", "b"]);
});

test("a-test-no-list-or-rename-explains-leaves-the-total-unknown", () => {
  const list = testListOf(LISTED, { perTest: recordsOf(["sums-two-lines", "written-by-hand"]) });

  assert.deepEqual(list, { tests: ["sums-two-lines", "written-by-hand"], complete: false }, "the seen tests alone, with no invented total");
});

test("the-publish-run-reads-the-code-runs-renames-and-cuts-as-the-code-run-did", () => {
  const ledger = {
    kind: "code",
    tests: { perTest: recordsOf(["sums-two-lines", "sums-two-lines-2", "empty-is-zero"]), renamed: { "sums-two-lines": [{ test_function: "a" }, { test_function: "b" }] }, cut: [{ id: "rejects-negative", reason: "r", by: "human" }] },
  };
  const codeRun = codeRunOf(ledger);

  assert.deepEqual(testListOf(LISTED, codeRun), testListOf(LISTED, ledger.tests), "the kept code run gives the same list as its ledger did");
  assert.deepEqual(testListOf(LISTED, codeRun), { tests: ["sums-two-lines", "sums-two-lines-2", "empty-is-zero", "rounds-half-up"], complete: true });
});
