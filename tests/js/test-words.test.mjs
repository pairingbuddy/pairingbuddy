// The one wording of how far the tests are, read by the pane's TESTS row, the task page and the report. A test that passed at
// RED before any new code was "covered" in pb's records, a word a reader took for code coverage; it reads "already passed".
import { test } from "node:test";
import assert from "node:assert/strict";
import { ALREADY_PASSED, ALREADY_PASSED_WHY, countSentence, foldedSentence } from "../../shared-node/test-words.mjs";

test("while the build runs the count is one sentence that adds up to the total", () => {
  assert.equal(countSentence({ total: 36, done: 23, covered: 6, settled: false }), "23 of 36 done · 6 already passed · 7 to go");
});

test("a part that is zero is left out, but the done count always stays", () => {
  assert.equal(countSentence({ total: 4, done: 0, covered: 0, settled: false }), "0 of 4 done · 4 to go");
  assert.equal(countSentence({ total: 4, done: 3, covered: 1, settled: false }), "3 of 4 done · 1 already passed");
});

test("once the build is over the count says how many pass, the already passed ones among them", () => {
  assert.equal(countSentence({ total: 36, done: 30, covered: 6, settled: true }), "✓ 36 of 36 pass (6 already passed)");
  assert.equal(countSentence({ total: 3, done: 2, covered: 0, settled: true }), "2 of 3 pass · 1 not passing");
});

test("with the total not known yet the folded counts read as one sentence too", () => {
  assert.equal(foldedSentence({ done: 23, covered: 6 }), "23 done · 6 already passed");
  assert.equal(foldedSentence({ done: 0, covered: 2 }), "2 already passed");
  assert.equal(foldedSentence({ done: 0, covered: 0 }), "");
});

test("no surface says covered: the short word and its plain why", () => {
  assert.equal(ALREADY_PASSED, "already passed");
  assert.equal(ALREADY_PASSED_WHY, "it passed at once, and pb saw it fail with the code it tests taken away, so no new code was needed");
  for (const text of [countSentence({ total: 9, done: 2, covered: 3, settled: false }), countSentence({ total: 5, done: 2, covered: 3, settled: true }), foldedSentence({ done: 1, covered: 1 })]) {
    assert.doesNotMatch(text, /covered|◌/);
  }
});
