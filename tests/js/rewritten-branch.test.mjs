// Whether publishing a fix unit rewrites its PR branch is a fact of the tree (progress rule 2): the PR head git holds
// (the remote-tracking ref of the branch) is in the unit head's history or it is not. No stored record of an earlier
// rebase decides it.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { rewrittenBranch } from "../../shared-node/approval-carry.mjs";
import { env } from "./cli-repo-fixture.mjs";

const git = (dir, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: dir, env: env(), encoding: "utf8" }).trim();
const commit = (dir, message) => {
  git(dir, "commit", "-q", "--allow-empty", "-m", message);
  return git(dir, "rev-parse", "HEAD");
};

// A repo on branch widget whose PR head (refs/remotes/origin/widget) is prHead.
function repoWithPr() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pb-rewritten-")));
  git(dir, "init", "-q", "-b", "orders");
  const base = commit(dir, "orders");
  git(dir, "checkout", "-q", "-b", "widget");
  const prHead = commit(dir, "widget");
  git(dir, "update-ref", "refs/remotes/origin/widget", prHead);
  return { dir, base, prHead };
}
const FIX = { branch: "widget", fixOf: "https://example.invalid/pr/1" };

describe("rewrittenBranch: the PR head against the unit's head, in git", () => {
  test("a head that holds the PR head pushes on top of it: nothing is rewritten, whatever a record says", () => {
    const { dir } = repoWithPr();
    commit(dir, "fix on top");

    assert.equal(rewrittenBranch(dir, { ...FIX, rebased: { headBefore: "c".repeat(40) } }), null);
  });

  test("a head that lost the PR head force-pushes over it", () => {
    const { dir, base, prHead } = repoWithPr();
    git(dir, "reset", "-q", "--hard", base);
    commit(dir, "the same fix, rebased");

    assert.match(rewrittenBranch(dir, FIX), new RegExp(`widget.*force-push.*${prHead.slice(0, 7)}`));
  });

  test("a unit that fixes no PR, or a PR head git never saw, rewrites nothing", () => {
    const { dir, base } = repoWithPr();
    git(dir, "reset", "-q", "--hard", base);

    assert.equal(rewrittenBranch(dir, { branch: "widget" }), null);
    git(dir, "update-ref", "-d", "refs/remotes/origin/widget");
    assert.equal(rewrittenBranch(dir, FIX), null);
  });
});
