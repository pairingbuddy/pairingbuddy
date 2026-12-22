// The one wording of how far the tests are, read by the pane's TESTS row, the task page, the report and the end summary. Its
// headline is what a human means by done: the tests that pass now, out of the total. A test that passed at once ("covered"
// in pb's records) is only the detail after it: it "needed no new code". Synthetic fixtures only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ALREADY_PASSED, ALREADY_PASSED_WHY, countSentence, foldedSentence } from "../../shared-node/test-words.mjs";
import { testCounts } from "../../shared-node/now-building.mjs";
import { renderTaskPage } from "../../shared-node/task-page.mjs";
import { renderReport } from "../../shared-node/report.mjs";
import { codeRunOf, endRows } from "../../shared-node/end-state.mjs";
import { scenarioTree } from "../../shared-node/standing-scenarios.mjs";

test("while the build runs the headline is how many pass of the total, then what is left, then the detail", () => {
  assert.equal(countSentence({ total: 20, done: 5, covered: 13, settled: false }), "18 of 20 pass · 2 to go (13 needed no new code)");
  assert.equal(countSentence({ total: 4, done: 0, covered: 0, settled: false }), "0 of 4 pass · 4 to go");
  assert.equal(countSentence({ total: 4, done: 3, covered: 1, settled: false }), "✓ 4 of 4 pass (1 needed no new code)");
});

test("once the build is over what is left reads not passing, and cut tests are said plainly", () => {
  assert.equal(countSentence({ total: 36, done: 30, covered: 6, settled: true }), "✓ 36 of 36 pass (6 needed no new code)");
  assert.equal(countSentence({ total: 3, done: 2, covered: 0, settled: true }), "2 of 3 pass · 1 not passing");
  assert.equal(countSentence({ total: 3, done: 2, covered: 1, settled: true, cut: 2 }), "✓ 3 of 3 pass · 2 cut (1 needed no new code)");
});

test("with the total not known yet the folded counts say how many pass, the same way", () => {
  assert.equal(foldedSentence({ done: 23, covered: 6 }), "29 pass (6 needed no new code)");
  assert.equal(foldedSentence({ done: 2, covered: 0 }), "2 pass");
  assert.equal(foldedSentence({ done: 0, covered: 0 }), "");
});

test("no surface says covered: the short word and its plain why", () => {
  assert.equal(ALREADY_PASSED, "needed no new code");
  assert.equal(ALREADY_PASSED_WHY, "it passed at once, and pb saw it fail under a tiny change to the code it tests, so no new code was needed");
  for (const text of [countSentence({ total: 9, done: 2, covered: 3, settled: false }), countSentence({ total: 5, done: 2, covered: 3, settled: true }), foldedSentence({ done: 1, covered: 1 })]) {
    assert.doesNotMatch(text, /covered|◌|already passed/);
  }
});

// Live: TESTS read "5 of 20 done · 13 already passed · 2 to go" while 18 passed, and the human read it as only 5 finished.
// The family: a task with 5 tests built, 13 that passed at once and 2 left reads "18 of 20 pass" in every place a count shows.
test("5 built, 13 passed at once and 2 left read 18 of 20 pass in every place", () => {
  const ids = Array.from({ length: 20 }, (_, n) => `t${String(n + 1).padStart(2, "0")}`);
  const red = { stage: "code-tdd", attempt: 1, done: true, passed: true, exitCodes: [1] };
  const record = (n) => (n < 5 ? { red, green: { done: true, passed: true } } : n < 18 ? { covered: { done: true } } : { red });
  const perTest = Object.fromEntries(ids.map((id, n) => [id, record(n)]));
  const ledger = { task: "Add order totals", stage: { name: "code-tdd", status: "active" }, tests: { perTest } };
  const cases = ids.map((id) => ({ test_case_id: id, description: `case ${id}` }));
  const tree = scenarioTree([{ scenario_id: "s", description: "Totals", test_cases: cases }]);
  const rows = ids.map((id) => ({ test_id: id, test_case_id: id, scenario_id: "s" }));
  const counts = testCounts({ tests: rows, perTest });

  const places = {
    "pane TESTS row": countSentence({ ...counts, settled: false }),
    "pane folded counts": foldedSentence(counts),
    "task page": renderTaskPage({ ledger, tree, rows, tests: ids }),
    report: renderReport({ ledger, spawns: [], tests: ids, testsComplete: true, scenarioTree: tree, testRows: rows }),
  };
  const built = endRows({ codeRun: { ...codeRunOf(ledger), taskEndPassed: true }, changed: ["cart.py"] }).done;

  for (const [place, text] of Object.entries(places)) {
    assert.match(text, /\b18 (of 20 )?pass\b/, `${place} leads with the tests that pass: ${text.slice(0, 200)}`);
    assert.ok(text.includes("13 needed no new code"), `${place} gives the passed-at-once ones as detail`);
    assert.doesNotMatch(text, /\b5 of 20\b|13 already passed/, `${place} never leads with the built ones alone`);
  }
  assert.equal(built, "cart.py", "the end summary's BUILT row names what was built and leaves the count to TESTS, never a second count");
});
