// Scenario: the Solo entry point takes a plan file, sets up a worktree and drives a normal session under the auto
// policy through the watcher. Placeholders: each one fails until its case is built.
import { test } from "node:test";
import assert from "node:assert/strict";

test("entry point creates a worktree on a new branch and runs the session there", () => {
  assert.fail("not implemented: entry-creates-worktree-and-runs-there");
});

test("first claude launch is headless auto with the code command and no skip flag", () => {
  assert.fail("not implemented: entry-first-session-is-normal-auto-run");
});

test("watcher resumes the same session with go on when work is left", () => {
  assert.fail("not implemented: entry-resumes-same-session");
});

test("a gitignored plan file is readable from the worktree at the prompt path", () => {
  assert.fail("not implemented: entry-untracked-plan-reachable");
});

test("rerunning the entry point for the same plan reuses its worktree and branch", () => {
  assert.fail("not implemented: entry-rerun-reuses-worktree");
});

test("a missing plan file is refused with no worktree and no session", () => {
  assert.fail("not implemented: entry-missing-plan-refused");
});
