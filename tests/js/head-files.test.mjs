// HEAD and the remote's default branch read as plain files, so pb asks git only when the files cannot say: each git
// process costs more than the read. headFromFiles and remoteHeadFromFiles answer null for anything unusual, and the
// caller then asks git, so the answer is always git's.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { headFromFiles, remoteHeadFromFiles } from "../../shared-node/git-files.mjs";
import { branchOf, headOf } from "../../shared-node/checkpoint.mjs";
import { defaultBranchOf } from "../../shared-node/gitconf.mjs";

const A = "a".repeat(40);
const B = "b".repeat(40);

// A repo top with a .git folder written by hand: files maps paths under .git to their text.
function handRepo(files) {
  const root = mkdtempSync(join(tmpdir(), "pb-head-files-"));
  for (const [path, text] of Object.entries({ config: "[core]\n\tbare = false\n", ...files })) {
    mkdirSync(join(root, ".git", path, ".."), { recursive: true });
    writeFileSync(join(root, ".git", path), text);
  }
  return root;
}

describe("headFromFiles", () => {
  test("a branch with a loose ref names the branch and its commit", () => {
    const root = handRepo({ HEAD: "ref: refs/heads/feature\n", "refs/heads/feature": `${A}\n` });

    assert.deepEqual(headFromFiles(root), { branch: "feature", sha: A });
  });

  test("a branch only in packed-refs takes its commit from there", () => {
    const root = handRepo({ HEAD: "ref: refs/heads/main\n", "packed-refs": `# pack-refs with: peeled fully-peeled sorted\n${B} refs/heads/other\n${A} refs/heads/main\n` });

    assert.deepEqual(headFromFiles(root), { branch: "main", sha: A });
  });

  test("a loose ref wins over packed-refs, as in git", () => {
    const root = handRepo({ HEAD: "ref: refs/heads/main\n", "refs/heads/main": `${B}\n`, "packed-refs": `${A} refs/heads/main\n` });

    assert.deepEqual(headFromFiles(root), { branch: "main", sha: B });
  });

  test("a branch with no commit yet has no sha", () => {
    const root = handRepo({ HEAD: "ref: refs/heads/main\n" });

    assert.deepEqual(headFromFiles(root), { branch: "main", sha: null });
  });

  test("a detached HEAD has no branch", () => {
    const root = handRepo({ HEAD: `${A}\n` });

    assert.deepEqual(headFromFiles(root), { branch: null, sha: A });
  });

  test("a linked worktree reads its HEAD in its own git dir and the refs in the common dir", () => {
    const main = handRepo({ HEAD: "ref: refs/heads/main\n", "refs/heads/main": `${A}\n`, "refs/heads/wt": `${B}\n` });
    mkdirSync(join(main, ".git", "worktrees", "wt"), { recursive: true });
    writeFileSync(join(main, ".git", "worktrees", "wt", "HEAD"), "ref: refs/heads/wt\n");
    writeFileSync(join(main, ".git", "worktrees", "wt", "commondir"), "../..\n");
    const linked = mkdtempSync(join(tmpdir(), "pb-head-linked-"));
    writeFileSync(join(linked, ".git"), `gitdir: ${join(main, ".git", "worktrees", "wt")}\n`);

    assert.deepEqual(headFromFiles(linked), { branch: "wt", sha: B });
  });

  for (const [name, files] of [
    ["a ref that is itself symbolic", { HEAD: "ref: refs/heads/a\n", "refs/heads/a": "ref: refs/heads/b\n" }],
    ["a ref file that is not a hash", { HEAD: "ref: refs/heads/a\n", "refs/heads/a": "nonsense\n" }],
    ["a HEAD that is neither a ref nor a hash", { HEAD: "garbage\n" }],
    ["a repo whose refs are in reftable", { HEAD: "ref: refs/heads/.invalid\n", config: "[core]\n\trepositoryformatversion = 1\n[extensions]\n\trefstorage = reftable\n" }],
  ]) {
    test(`${name} is left to git`, () => {
      assert.equal(headFromFiles(handRepo(files)), null);
    });
  }

  test("a folder below the repo top is left to git", () => {
    const root = handRepo({ HEAD: "ref: refs/heads/main\n", "refs/heads/main": `${A}\n` });
    mkdirSync(join(root, "sub"));

    assert.equal(headFromFiles(join(root, "sub")), null);
  });

  test("a folder outside any repo is left to git", () => {
    assert.equal(headFromFiles(mkdtempSync(join(tmpdir(), "pb-no-repo-"))), null);
  });

  test("git's own environment for where the repo is leaves it to git", () => {
    const root = handRepo({ HEAD: "ref: refs/heads/main\n", "refs/heads/main": `${A}\n` });
    for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR"]) {
      process.env[name] = root;
      try {
        assert.equal(headFromFiles(root), null, name);
      } finally {
        delete process.env[name];
      }
    }
  });
});

describe("remoteHeadFromFiles", () => {
  test("the remote's HEAD names its default branch", () => {
    const root = handRepo({ HEAD: "ref: refs/heads/main\n", "refs/remotes/origin/HEAD": "ref: refs/remotes/origin/trunk\n" });

    assert.deepEqual(remoteHeadFromFiles(root, "origin"), { branch: "trunk" });
  });

  test("no remote HEAD file means git knows none", () => {
    const root = handRepo({ HEAD: "ref: refs/heads/main\n" });

    assert.deepEqual(remoteHeadFromFiles(root, "origin"), { branch: null });
  });

  for (const [name, root, remote] of [
    ["a remote HEAD that is a hash", () => handRepo({ HEAD: "ref: refs/heads/main\n", "refs/remotes/origin/HEAD": `${A}\n` }), "origin"],
    ["a remote name with path characters", () => handRepo({ HEAD: "ref: refs/heads/main\n" }), "../x"],
  ]) {
    test(`${name} is left to git`, () => {
      assert.equal(remoteHeadFromFiles(root(), remote), null);
    });
  }
});

// The real git and the files agree, for every repo shape pb meets.
describe("the answers are git's", () => {
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  function realRepo() {
    const root = mkdtempSync(join(tmpdir(), "pb-head-real-"));
    git(root, "init", "-q", "-b", "main");
    git(root, "config", "user.name", "t");
    git(root, "config", "user.email", "t@t");
    git(root, "config", "commit.gpgsign", "false");
    return root;
  }
  const commit = (root) => git(root, "commit", "-q", "--allow-empty", "-m", "x");
  const askGit = (root) => ({
    branch: (() => {
      try {
        return git(root, "symbolic-ref", "-q", "HEAD").replace(/^refs\/heads\//, "");
      } catch {
        return null;
      }
    })(),
    sha: (() => {
      try {
        return git(root, "rev-parse", "-q", "--verify", "HEAD");
      } catch {
        return null;
      }
    })(),
  });

  for (const [name, make] of [
    ["an unborn branch", (root) => root],
    ["a branch with a commit", (root) => (commit(root), root)],
    ["packed refs", (root) => (commit(root), git(root, "pack-refs", "--all"), root)],
    ["a detached HEAD", (root) => (commit(root), git(root, "checkout", "-q", "--detach"), root)],
    ["a linked worktree", (root) => {
      commit(root);
      const linked = join(mkdtempSync(join(tmpdir(), "pb-head-wt-")), "wt");
      git(root, "worktree", "add", "-q", "-b", "side", linked);
      git(linked, "commit", "-q", "--allow-empty", "-m", "y");
      return linked;
    }],
  ]) {
    test(`${name}: branchOf and headOf say what git says, through the files`, () => {
      const root = make(realRepo());

      assert.notEqual(headFromFiles(root), null);
      assert.deepEqual({ branch: branchOf(root), sha: headOf(root) }, askGit(root));
    });
  }

  test("the remote's default branch is what git says", () => {
    const root = realRepo();
    commit(root);
    git(root, "update-ref", "refs/remotes/origin/trunk", "HEAD");
    git(root, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");

    assert.equal(defaultBranchOf(root, "origin"), "trunk");
    rmSync(join(root, ".git", "refs", "remotes", "origin", "HEAD"));
    assert.equal(defaultBranchOf(root, "origin"), null);
  });
});
