// The 13 questions one auto unit piled up (fixtures/piled-up-questions.json, pb's own, kept as raised): most of Task 115a's
// were the same doubt about worktree_root and the D21 defaults, asked again from different steps in different words.
// Each later question is checked against the open ones raised before it, as pb sees them when it comes in.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { repeatCandidates } from "../../shared-node/questions.mjs";

const { questions } = JSON.parse(readFileSync(new URL("./fixtures/piled-up-questions.json", import.meta.url), "utf8"));
// Question n (1-based) against the ones before it: the numbers of those it may repeat.
const candidatesOf = (n) => repeatCandidates({ questions: questions.slice(0, n - 1) }, questions[n - 1]).map(({ n: m }) => m);

test("every later doubt about worktree_root, the D21 defaults and their pinned tests comes back as a repeat of an earlier one", () => {
  for (const n of [3, 4, 5, 7, 8, 10]) assert.ok(candidatesOf(n).length > 0, `question ${n}: ${questions[n - 1].ambiguity}`);
  assert.ok(candidatesOf(3).includes(2), "the first repeat points at the first of them");
});

test("doubts about other things stay separate: the .gitignore failures, resolveWorktreeRoot, an outside root, and the three of Task 115b", () => {
  for (const n of [1, 2, 6, 9, 11, 12, 13]) assert.deepEqual(candidatesOf(n), [], `question ${n}: ${questions[n - 1].ambiguity}`);
});
