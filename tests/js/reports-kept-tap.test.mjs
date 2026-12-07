// Scenario run-reports-survive-worktree-removal: the tap's keep-local closes the unit's worktree and keeps the report in the root.
import { test } from "node:test";
import assert from "node:assert/strict";

const PLACEHOLDER = "placeholder: not implemented";

test("reports-kept-after-tap-keep-local-removes-worktree", () => {
  assert.fail(PLACEHOLDER);
});
