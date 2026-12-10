import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { prMergedOnHost } from "../../shared-node/publish.mjs";
import { pbWithEnv } from "./cli-repo-fixture.mjs";
import { installGhShim, viewEnv } from "./gh-shim-fixture.mjs";
import { git, readUnitRecord } from "./publish-fixture.mjs";
import { publishRun, remoteRef, setGitConfig } from "./publishable-unit-fixture.mjs";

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

// After a squash merge on the shim, the clean worktree is removed and the local branch deleted.
test("squash-merge-removes-worktree-and-branch", () => {
  const { repo, branch } = publishRun({ approve: false });
  const worktree = readUnitRecord(repo).worktree;
  const root = { dir: repo.rootDir };
  const gh = installGhShim();
  const squashMerged = viewEnv({ head: branch, base: "main", state: "MERGED" });
  assert.equal(git(root, "branch", "--list", branch).includes(branch), true, "the unit branch exists before clean-up");

  const result = pbWithEnv(repo, gh.env(squashMerged), "unit", "cleanup");

  assert.equal(result.code, 0, `pb unit cleanup after a squash merge: ${result.stderr}`);
  assert.equal(existsSync(worktree), false, "the clean worktree folder is gone");
  assert.equal(git(root, "worktree", "list", "--porcelain").includes(`worktree ${worktree}`), false, "git no longer lists the worktree");
  assert.equal(git(root, "branch", "--list", branch), "", "the local branch is deleted");
});

// A worktree holding only ignored files counts as clean and is removed.
test("ignored-files-do-not-block", () => {
  const { repo, branch } = publishRun({ approve: false });
  const worktree = readUnitRecord(repo).worktree;
  const root = { dir: repo.rootDir };
  appendFileSync(join(git(root, "rev-parse", "--absolute-git-dir"), "info", "exclude"), "build-output.log\n");
  writeFileSync(join(worktree, "build-output.log"), "ignored build output\n");
  assert.equal(git({ dir: worktree }, "status", "--porcelain"), "", "the ignored file leaves the worktree clean for git");
  const gh = installGhShim();
  const merged = viewEnv({ head: branch, base: "main", state: "MERGED" });

  const result = pbWithEnv(repo, gh.env(merged), "unit", "cleanup");

  assert.equal(result.code, 0, `pb unit cleanup with only ignored files in the worktree: ${result.stderr}`);
  assert.equal(existsSync(worktree), false, "the worktree holding only ignored files is removed");
  assert.equal(git(root, "branch", "--list", branch), "", "the local branch is deleted");
});

// With cleanup.local false, a merged unit's worktree and branch are left and nothing is deleted.
test("cleanup-local-off-leaves-all", () => {
  const { repo, branch } = publishRun({ approve: false });
  const worktree = readUnitRecord(repo).worktree;
  const root = { dir: repo.rootDir };
  setGitConfig(repo, { cleanup: { local: false } });
  const gh = installGhShim();
  const merged = viewEnv({ head: branch, base: "main", state: "MERGED" });

  const result = pbWithEnv(repo, gh.env(merged), "unit", "cleanup");

  assert.equal(result.code, 0, `pb unit cleanup with cleanup.local false: ${result.stderr}`);
  assert.equal(existsSync(worktree), true, "the merged unit's worktree is left");
  assert.equal(git(root, "branch", "--list", "--format=%(refname:short)", branch), branch, "the local branch is left");
  assert.equal(existsSync(join(repo.dir, ".pairingbuddy", "run", "unit.json")), true, "the unit is not closed");
});

// Running clean-up again after it finished, with worktree and branch already gone, succeeds without error.
test("cleanup-is-idempotent", () => {
  const { repo, branch } = publishRun({ approve: false });
  const worktree = readUnitRecord(repo).worktree;
  const root = { dir: repo.rootDir };
  const gh = installGhShim();
  const merged = viewEnv({ head: branch, base: "main", state: "MERGED" });
  const first = pbWithEnv(repo, gh.env(merged), "unit", "cleanup");
  assert.equal(first.code, 0, `the first pb unit cleanup: ${first.stderr}`);

  const second = pbWithEnv(repo, gh.env(merged), "unit", "cleanup");

  assert.equal(second.code, 0, `pb unit cleanup run again after it finished: ${second.stderr}`);
  const secondResult = JSON.parse(second.stdout);
  assert.equal(secondResult.result, "kept", "the second clean-up reports the unit as kept, not cleaned again");
  assert.match(secondResult.reason, /already cleaned up/, "the second clean-up says it was already cleaned up");
  assert.equal(existsSync(worktree), false, "the worktree stays gone");
  assert.equal(git(root, "branch", "--list", branch), "", "the local branch stays gone");
});

// Scenario dirty-and-unmerged-safety

// When the worktree is kept as dirty, the local branch is not deleted either, since git refuses to delete a branch
// checked out in a worktree.
test("dirty-keeps-branch", () => {
  const { repo, branch } = publishRun({ approve: false });
  const worktree = readUnitRecord(repo).worktree;
  const root = { dir: repo.rootDir };
  writeFileSync(join(worktree, "uncommitted.txt"), "work in progress\n");
  const gh = installGhShim();
  const merged = viewEnv({ head: branch, base: "main", state: "MERGED" });

  const result = pbWithEnv(repo, gh.env(merged), "unit", "cleanup");

  assert.equal(result.code, 0, `pb unit cleanup with a dirty worktree: ${result.stderr}`);
  assert.equal(existsSync(worktree), true, "the dirty worktree is kept");
  assert.equal(git(root, "branch", "--list", "--format=%(refname:short)", branch), branch, "the local branch is not deleted either");
});

// A unit whose PR is not merged keeps its worktree, local branch and remote branch.
test("unmerged-pr-deletes-nothing", () => {
  const { repo, branch } = publishRun({ approve: false });
  const worktree = readUnitRecord(repo).worktree;
  const root = { dir: repo.rootDir };
  git(root, "push", "-q", "origin", branch);
  const remoteTipBefore = remoteRef(repo, `refs/heads/${branch}`);
  assert.notEqual(remoteTipBefore, null, "the unit branch is on the remote before clean-up");
  const gh = installGhShim();
  const open = viewEnv({ head: branch, base: "main", state: "OPEN" });

  const result = pbWithEnv(repo, gh.env(open), "unit", "cleanup");

  assert.equal(result.code, 0, `pb unit cleanup with an unmerged PR: ${result.stderr}`);
  assert.equal(existsSync(worktree), true, "the unmerged unit's worktree is kept");
  assert.equal(git(root, "branch", "--list", "--format=%(refname:short)", branch), branch, "the local branch is kept");
  assert.equal(remoteRef(repo, `refs/heads/${branch}`), remoteTipBefore, "the remote branch is kept at the same tip");
  assert.equal(existsSync(join(repo.dir, ".pairingbuddy", "run", "unit.json")), true, "the unit is not closed");
});

// Clean-up never force-removes a worktree or force-deletes a branch to get past a refusal; the refusal is reported.
test("no-force-delete-of-unmerged-commits", () => {
  const { repo, branch } = publishRun({ approve: false });
  const worktree = readUnitRecord(repo).worktree;
  const root = { dir: repo.rootDir };
  git(root, "worktree", "lock", "--reason", "held by a person", worktree);
  const gh = installGhShim();
  const merged = viewEnv({ head: branch, base: "main", state: "MERGED" });

  const result = pbWithEnv(repo, gh.env(merged), "unit", "cleanup");

  assert.equal(result.code, 0, `pb unit cleanup with a worktree git refuses to remove: ${result.stderr}`);
  const report = JSON.parse(result.stdout);
  assert.equal(report.result, "kept", "the refusal leaves the unit kept, not cleaned");
  assert.match(report.reason, /git would not remove it/, "the refusal is reported with git's own reason");
  assert.equal(existsSync(worktree), true, "the locked worktree is not force-removed");
  assert.equal(git(root, "branch", "--list", "--format=%(refname:short)", branch), branch, "the local branch is not force-deleted");
  assert.equal(existsSync(join(repo.dir, ".pairingbuddy", "run", "unit.json")), true, "the unit is not closed");
});
