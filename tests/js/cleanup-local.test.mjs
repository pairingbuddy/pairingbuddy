import { test } from "node:test";
import assert from "node:assert/strict";
import { prMergedOnHost } from "../../shared-node/publish.mjs";

// Scenarios merged-detection, local-cleanup and dirty-and-unmerged-safety: pb sees a unit's PR as merged from the host,
// clean-up removes a clean merged unit's worktree and branch, and a dirty or unmerged unit is kept.

// Scenario merged-detection

// A PR the host reports as MERGED counts as merged even when the branch tip is not an ancestor of the base (squash merge).
test("merged-by-host-state", () => {
  const squashMergedView = { state: "MERGED", headRefName: "unit/a", baseRefName: "main", headRefOid: "tip-not-in-main" };

  const merged = prMergedOnHost(squashMergedView);

  assert.equal(merged, true, "a PR the host reports MERGED counts as merged without any ancestry check");
});

// An open or closed-unmerged PR does not count as merged and nothing is removed.
test("open-pr-not-merged", () => {
  const openView = { state: "OPEN", headRefName: "unit/a", baseRefName: "main", headRefOid: "tip-a" };
  const closedView = { state: "CLOSED", headRefName: "unit/a", baseRefName: "main", headRefOid: "tip-a" };

  const openMerged = prMergedOnHost(openView);
  const closedMerged = prMergedOnHost(closedView);

  assert.equal(openMerged, false, "an open PR does not count as merged");
  assert.equal(closedMerged, false, "a PR closed without merging does not count as merged");
});

// A unit with no PR on the host is not treated as merged.
test("no-pr-not-merged", () => {
  const noViewFromHost = null;
  const missingView = undefined;

  const nullMerged = prMergedOnHost(noViewFromHost);
  const undefinedMerged = prMergedOnHost(missingView);

  assert.equal(nullMerged, false, "a unit with no PR view from the host is not merged");
  assert.equal(undefinedMerged, false, "a missing PR view is not merged");
});

// Scenario local-cleanup

// After a squash merge on the shim, the clean worktree is removed, the local branch deleted, worktrees pruned and the unit closed.
test("squash-merge-removes-worktree-and-branch", () => {
  assert.fail("placeholder: not implemented");
});

// A worktree holding only ignored files counts as clean and is removed.
test("ignored-files-do-not-block", () => {
  assert.fail("placeholder: not implemented");
});

// With cleanup.local false, a merged unit's worktree and branch are left and nothing is deleted.
test("cleanup-local-off-leaves-all", () => {
  assert.fail("placeholder: not implemented");
});

// Running clean-up again after it finished, with worktree and branch already gone, succeeds without error.
test("cleanup-is-idempotent", () => {
  assert.fail("placeholder: not implemented");
});

// Scenario dirty-and-unmerged-safety

// When the worktree is kept as dirty, the local branch is not deleted either, since git refuses to delete a branch
// checked out in a worktree.
test("dirty-keeps-branch", () => {
  assert.fail("placeholder: not implemented");
});

// A unit whose PR is not merged keeps its worktree, local branch and remote branch.
test("unmerged-pr-deletes-nothing", () => {
  assert.fail("placeholder: not implemented");
});

// Clean-up never force-removes a worktree or force-deletes a branch to get past a refusal; the refusal is reported.
test("no-force-delete-of-unmerged-commits", () => {
  assert.fail("placeholder: not implemented");
});
