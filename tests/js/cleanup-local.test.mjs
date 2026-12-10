import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { prMergedOnHost } from "../../shared-node/publish.mjs";
import { pbWithEnv } from "./cli-repo-fixture.mjs";
import { installGhShim, viewEnv } from "./gh-shim-fixture.mjs";
import { git, readUnitRecord } from "./publish-fixture.mjs";
import { publishRun } from "./publishable-unit-fixture.mjs";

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
  const { repo, branch } = publishRun({ approve: false });
  const worktree = readUnitRecord(repo).worktree;
  const root = { dir: repo.rootDir };
  const gh = installGhShim();
  const squashMerged = viewEnv({ head: branch, base: "main", state: "MERGED" });
  assert.equal(git(root, "branch", "--list", branch), `+ ${branch}`, "the unit branch exists, checked out in its worktree, before clean-up");
  assert.notEqual(git(root, "rev-parse", branch), git(root, "rev-parse", "main"), "the unit branch holds commits main lacks, as after a squash merge");

  const result = pbWithEnv(repo, gh.env(squashMerged), "unit", "cleanup");

  assert.equal(result.code, 0, `pb unit cleanup after a squash merge: ${result.stderr}`);
  assert.equal(existsSync(worktree), false, "the clean worktree folder is gone");
  assert.equal(git(root, "worktree", "list", "--porcelain").includes(`worktree ${worktree}`), false, "git no longer lists the worktree");
  assert.equal(git(root, "branch", "--list", branch), "", "the local branch is deleted");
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
