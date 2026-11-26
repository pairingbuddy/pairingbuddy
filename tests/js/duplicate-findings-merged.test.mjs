// Task 114: findings from different lenses at the same place become one entry with one outcome, and every cut gist is marked.
import { test } from "node:test";
import assert from "node:assert/strict";

test("same-place-findings-merge-to-one", () => {
  assert.fail("not implemented: two findings at the same file and line from different lenses appear once in REVIEW and the report");
});

test("merged-finding-has-single-outcome", () => {
  assert.fail("not implemented: a merged finding never shows both 'fixed' and 'left as is'; the issue count and the fixed and left-as-is counts match the merged entries");
});

test("cut-gist-ends-with-ellipsis-at-80", () => {
  assert.fail("not implemented: a finding gist cut at the 80-column pane width ends with an ellipsis, as it already does at 60 columns");
});
