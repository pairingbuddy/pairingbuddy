import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

import { statusText } from "../../shared-node/next-action.mjs";

// Scenario worktree-path-shown: /pb shows the worktree path so the human can cd there.
test("pb shows the worktree path for the open unit", () => {
  const worktree = "/work/trees/feature/x";
  const status = { stage: null, stop: null, needsHuman: null, next: null, worktree };

  const lines = statusText(status, { owner: null }).split("\n");

  assert.ok(lines.includes(`Worktree:  ${worktree}`), `expected a Worktree line naming ${worktree}, got: ${lines.join(" | ")}`);
});
