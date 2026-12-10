import { test } from "node:test";
import assert from "node:assert/strict";
import { prMergedOnHost } from "../../shared-node/publish.mjs";

// Scenarios merged-detection, local-cleanup and dirty-and-unmerged-safety: pb sees a unit's PR as merged from the host,
// clean-up removes a clean merged unit's worktree and branch, and a dirty or unmerged unit is kept.

// Scenario merged-detection

// A PR the host reports as MERGED counts as merged even when the branch tip is not an ancestor of the base (squash merge).
test("merged-by-host-state", () => {
  const squashMergedView = { state: "MERGED", headRefName: "unit-1", mergeCommit: { oid: "squash123" }, branchTipIsAncestorOfBase: false };

  const merged = prMergedOnHost(squashMergedView);

  assert.equal(merged, true, "a PR the host reports as MERGED counts as merged without an ancestry check");
});

// An open or closed-unmerged PR does not count as merged and nothing is removed.
test("open-pr-not-merged", () => {
  const openView = { state: "OPEN", headRefName: "unit-1", mergeCommit: null };
  const closedUnmergedView = { state: "CLOSED", headRefName: "unit-1", mergeCommit: null };

  const openMerged = prMergedOnHost(openView);
  const closedMerged = prMergedOnHost(closedUnmergedView);

  assert.equal(openMerged, false, "an OPEN PR does not count as merged");
  assert.equal(closedMerged, false, "a CLOSED PR that was not merged does not count as merged");
});

// A unit with no PR on the host is not treated as merged.
test("no-pr-not-merged", () => {
  const noPrView = null;
  const missingView = undefined;

  const noPrMerged = prMergedOnHost(noPrView);
  const missingMerged = prMergedOnHost(missingView);

  assert.equal(noPrMerged, false, "a unit with no PR on the host (null view) is not treated as merged");
  assert.equal(missingMerged, false, "a unit with no PR view at all (undefined) is not treated as merged");
});

// Scenario local-cleanup

// After a squash merge on the shim, the clean worktree is removed and the local branch deleted.
test("squash-merge-removes-worktree-and-branch", () => {
  assert.fail("not implemented: squash-merge-removes-worktree-and-branch");
});

// A worktree holding only ignored files counts as clean and is removed.
test("ignored-files-do-not-block", () => {
  assert.fail("not implemented: ignored-files-do-not-block");
});

// With cleanup.local false, a merged unit's worktree and branch are left and nothing is deleted.
test("cleanup-local-off-leaves-all", () => {
  assert.fail("not implemented: cleanup-local-off-leaves-all");
});

// Running clean-up again after it finished, with worktree and branch already gone, succeeds without error.
test("cleanup-is-idempotent", () => {
  assert.fail("not implemented: cleanup-is-idempotent");
});

// Scenario dirty-and-unmerged-safety

// When the worktree is kept as dirty, the local branch is not deleted either, since git refuses to delete a branch
// checked out in a worktree.
test("dirty-keeps-branch", () => {
  assert.fail("not implemented: dirty-keeps-branch");
});

// A unit whose PR is not merged keeps its worktree, local branch and remote branch.
test("unmerged-pr-deletes-nothing", () => {
  assert.fail("not implemented: unmerged-pr-deletes-nothing");
});

// Clean-up never force-removes a worktree or force-deletes a branch to get past a refusal; the refusal is reported.
test("no-force-delete-of-unmerged-commits", () => {
  assert.fail("not implemented: no-force-delete-of-unmerged-commits");
});
