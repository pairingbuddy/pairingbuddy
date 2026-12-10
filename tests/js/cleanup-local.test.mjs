import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { prMergedOnHost } from "../../shared-node/publish.mjs";
import { pbWithEnv } from "./cli-repo-fixture.mjs";
import { installGhShim, viewEnv } from "./gh-shim-fixture.mjs";
import { commitMore, git, readUnitRecord, unitFile } from "./publish-fixture.mjs";
import { publishRun, remoteRef, setGitConfig } from "./publishable-unit-fixture.mjs";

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
  const { repo, branch } = publishRun({ approve: false });
  const root = { dir: repo.rootDir };
  const worktree = readUnitRecord(repo).worktree;
  assert.ok(existsSync(worktree), "the unit's clean worktree exists before clean-up");
  const gh = installGhShim();
  const squashMerged = viewEnv({ head: branch, base: "main", state: "MERGED", mergeCommit: { oid: "squash123" } });

  const result = pbWithEnv(repo, gh.env(squashMerged), "unit", "cleanup");

  assert.equal(result.code, 0, `pb unit cleanup: ${result.stderr}`);
  assert.equal(JSON.parse(result.stdout).result, "cleaned", `the clean-up reports the unit as cleaned, stdout ${result.stdout}`);
  assert.equal(existsSync(worktree), false, "the unit's worktree folder is gone");
  assert.equal(git(root, "worktree", "list", "--porcelain").includes(`worktree ${worktree}`), false, "git no longer lists the worktree");
  assert.equal(git(root, "branch", "--list", branch), "", "the local branch is deleted");
  assert.equal(existsSync(`${repo.rootDir}/.pairingbuddy/run/unit.json`), false, "the unit is closed: its record is gone");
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
  const merged = viewEnv({ head: branch, base: "main", state: "MERGED", mergeCommit: { oid: "squash123" } });

  const result = pbWithEnv(repo, gh.env(merged), "unit", "cleanup");

  assert.equal(result.code, 0, `pb unit cleanup with only ignored files in the worktree: ${result.stderr}`);
  assert.equal(existsSync(worktree), false, "the worktree holding only ignored files is removed");
  assert.equal(git(root, "branch", "--list", branch), "", "the local branch is deleted");
});

// With cleanup.local false, a merged unit's worktree and branch are left and nothing is deleted.
test("cleanup-local-off-leaves-all", () => {
  const { repo, branch } = publishRun({ approve: false });
  const root = { dir: repo.rootDir };
  const worktree = readUnitRecord(repo).worktree;
  setGitConfig(repo, { cleanup: { local: false } });
  const gh = installGhShim();
  const merged = viewEnv({ head: branch, base: "main", state: "MERGED", mergeCommit: { oid: "squash123" } });

  const result = pbWithEnv(repo, gh.env(merged), "unit", "cleanup");

  assert.equal(result.code, 0, `pb unit cleanup with cleanup.local off: ${result.stderr}`);
  assert.equal(JSON.parse(result.stdout).result, "kept", `the clean-up reports the unit as kept, stdout ${result.stdout}`);
  assert.equal(existsSync(worktree), true, "the unit's worktree folder is still there");
  assert.equal(git(root, "worktree", "list", "--porcelain").includes(`worktree ${worktree}`), true, "git still lists the worktree");
  assert.notEqual(git(root, "branch", "--list", branch), "", "the local branch is not deleted");
  assert.equal(existsSync(unitFile(repo)), true, "the unit stays open: its record is still there");
});

// Running clean-up again after it finished, with worktree and branch already gone, succeeds without error.
test("cleanup-is-idempotent", () => {
  const { repo, branch } = publishRun({ approve: false });
  const root = { dir: repo.rootDir };
  const worktree = readUnitRecord(repo).worktree;
  const gh = installGhShim();
  const merged = viewEnv({ head: branch, base: "main", state: "MERGED", mergeCommit: { oid: "squash123" } });
  const first = pbWithEnv(repo, gh.env(merged), "unit", "cleanup");
  assert.equal(first.code, 0, `the first pb unit cleanup: ${first.stderr}`);

  const second = pbWithEnv(repo, gh.env(merged), "unit", "cleanup");

  assert.equal(second.code, 0, `the second pb unit cleanup exits 0: ${second.stderr}`);
  assert.equal(JSON.parse(second.stdout).ok, true, `the second clean-up is not an error, stdout ${second.stdout}`);
  assert.equal(existsSync(worktree), false, "the worktree stays gone");
  assert.equal(git(root, "branch", "--list", branch), "", "the local branch stays deleted");
});

// Scenario dirty-and-unmerged-safety

// When the worktree is kept as dirty, the local branch is not deleted either, since git refuses to delete a branch
// checked out in a worktree.
test("dirty-keeps-branch", () => {
  const { repo, branch } = publishRun({ approve: false });
  const root = { dir: repo.rootDir };
  const worktree = readUnitRecord(repo).worktree;
  writeFileSync(join(worktree, "uncommitted-work.txt"), "work not yet committed\n");
  assert.notEqual(git({ dir: worktree }, "status", "--porcelain"), "", "the uncommitted file makes the worktree dirty");
  const gh = installGhShim();
  const merged = viewEnv({ head: branch, base: "main", state: "MERGED", mergeCommit: { oid: "squash123" } });

  const result = pbWithEnv(repo, gh.env(merged), "unit", "cleanup");

  assert.equal(result.code, 0, `pb unit cleanup with a dirty worktree: ${result.stderr}`);
  const out = JSON.parse(result.stdout);
  assert.equal(out.result, "kept", `the clean-up reports the unit as kept, stdout ${result.stdout}`);
  assert.ok(out.reason.includes(worktree), `the dirty worktree is reported by its path, reason ${out.reason}`);
  assert.equal(existsSync(join(worktree, "uncommitted-work.txt")), true, "the uncommitted file is still there");
  assert.equal(git(root, "worktree", "list", "--porcelain").includes(`worktree ${worktree}`), true, "git still lists the worktree");
  assert.notEqual(git(root, "branch", "--list", branch), "", "the local branch is not deleted");
  assert.equal(existsSync(unitFile(repo)), true, "the unit stays open: its record is still there");
});

// A unit whose PR is not merged keeps its worktree, local branch and remote branch.
test("unmerged-pr-deletes-nothing", () => {
  const { repo, branch } = publishRun({ approve: false });
  const root = { dir: repo.rootDir };
  const worktree = readUnitRecord(repo).worktree;
  git(root, "push", "-q", "origin", branch);
  const remoteBefore = remoteRef(repo, `refs/heads/${branch}`);
  assert.notEqual(remoteBefore, null, "the unit branch is on the remote before clean-up");
  const gh = installGhShim();
  const open = viewEnv({ head: branch, base: "main", state: "OPEN", mergeCommit: null });

  const result = pbWithEnv(repo, gh.env(open), "unit", "cleanup");

  assert.equal(result.code, 0, `pb unit cleanup with an open PR: ${result.stderr}`);
  assert.equal(JSON.parse(result.stdout).result, "kept", `the clean-up reports the unit as kept, stdout ${result.stdout}`);
  assert.equal(existsSync(worktree), true, "the unit's worktree folder is still there");
  assert.equal(git(root, "worktree", "list", "--porcelain").includes(`worktree ${worktree}`), true, "git still lists the worktree");
  assert.notEqual(git(root, "branch", "--list", branch), "", "the local branch is not deleted");
  assert.equal(remoteRef(repo, `refs/heads/${branch}`), remoteBefore, "the remote branch is untouched");
  assert.equal(existsSync(unitFile(repo)), true, "the unit stays open: its record is still there");
});

// Clean-up never force-removes a worktree or force-deletes a branch to get past a refusal; the refusal is reported.
test("no-force-delete-of-unmerged-commits", () => {
  const { repo, branch } = publishRun({ approve: false });
  const root = { dir: repo.rootDir };
  const worktree = readUnitRecord(repo).worktree;
  const mergedTip = git({ dir: worktree }, "rev-parse", "HEAD");
  commitMore({ dir: worktree }, "after-the-merge");
  const unmergedTip = git({ dir: worktree }, "rev-parse", "HEAD");
  assert.notEqual(unmergedTip, mergedTip, "the unit's branch holds a commit the host's merge did not include");
  assert.equal(git({ dir: worktree }, "status", "--porcelain"), "", "the worktree is clean, so only the unmerged commit stands in the way");
  const gh = installGhShim();
  const merged = viewEnv({ head: branch, base: "main", state: "MERGED", mergeCommit: { oid: "squash123" }, headRefOid: mergedTip });

  const result = pbWithEnv(repo, gh.env(merged), "unit", "cleanup");

  assert.equal(result.code, 0, `pb unit cleanup with a commit the merge did not include: ${result.stderr}`);
  const out = JSON.parse(result.stdout);
  assert.equal(out.result, "kept", `the clean-up reports the unit as kept, stdout ${result.stdout}`);
  assert.ok(out.reason.includes(branch), `the refusal is reported with the branch it keeps, reason ${out.reason}`);
  assert.equal(git(root, "rev-parse", `refs/heads/${branch}`), unmergedTip, "the local branch is not force-deleted: it still holds the unmerged commit");
  assert.equal(existsSync(unitFile(repo)), true, "the unit stays open: its record is still there");
});
