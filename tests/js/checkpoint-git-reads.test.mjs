// How often a checkpoint asks git for the status. Each read is a git process, and a checkpoint runs on every step of
// every task, so a read that repeats one made a moment before with nothing written in between is waste.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import { branchOf, commitPaths, headOf, planCommit } from "../../shared-node/checkpoint.mjs";

function repoWithOneCommit() {
  const root = mkdtempSync(join(tmpdir(), "pb-git-reads-"));
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  git("init", "-q", "-b", "feature");
  git("config", "user.name", "t");
  git("config", "user.email", "t@t");
  git("config", "commit.gpgsign", "false");
  writeFileSync(join(root, "src.mjs"), "export const a = 1;\n");
  writeFileSync(join(root, "old.mjs"), "export const b = 2;\n");
  git("add", ".");
  git("commit", "-q", "-m", "start");
  return root;
}

// git on PATH is a script that writes each call's subcommand to a log, then runs the real git.
function countingGit() {
  const dir = mkdtempSync(join(tmpdir(), "pb-git-wrap-"));
  const log = join(dir, "calls.log");
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const script = join(dir, "git");
  writeFileSync(script, `#!/bin/sh\nfor a in "$@"; do case "$a" in -*) ;; *) echo "$a" >> "${log}"; break;; esac; done\nexec "${real}" "$@"\n`);
  chmodSync(script, 0o755);
  const before = process.env.PATH;
  process.env.PATH = `${dir}${delimiter}${before}`;
  return {
    statusCalls() {
      let text = "";
      try {
        text = readFileSync(log, "utf8");
      } catch {}
      return text.split("\n").filter((word) => word === "status").length;
    },
    restore() {
      process.env.PATH = before;
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

function docsReturn(root, files) {
  const artifacts = join(root, ".pairingbuddy", "artifacts");
  mkdirSync(artifacts, { recursive: true });
  writeFileSync(join(artifacts, "k1.json"), JSON.stringify({ pb_key: "k1", files_changed: files, commit_subject: "say it" }));
  return artifacts;
}

test("planning a commit reads the whole status once, besides the read of the listed paths", () => {
  const root = repoWithOneCommit();
  writeFileSync(join(root, "src.mjs"), "export const a = 3;\n");
  const artifacts = docsReturn(root, ["src.mjs"]);
  const git = countingGit();
  try {
    const plan = planCommit(root, artifacts, "docs", "k1");

    assert.deepEqual(plan.paths, ["src.mjs"]);
    assert.equal(git.statusCalls(), 2);
  } finally {
    git.restore();
  }
});

test("planning a rename still pairs the old name, with the same two status reads", () => {
  const root = repoWithOneCommit();
  rmSync(join(root, "old.mjs"));
  writeFileSync(join(root, "new.mjs"), "export const b = 2;\n");
  const artifacts = docsReturn(root, ["new.mjs"]);
  const git = countingGit();
  try {
    const plan = planCommit(root, artifacts, "docs", "k1");

    assert.deepEqual(plan.paths, ["new.mjs", "old.mjs"]);
    assert.equal(git.statusCalls(), 2);
  } finally {
    git.restore();
  }
});

test("a commit reads the status twice: the listed paths before staging, the whole tree after", () => {
  const root = repoWithOneCommit();
  writeFileSync(join(root, "src.mjs"), "export const a = 3;\n");
  const plan = { paths: ["src.mjs"], message: "docs: say it", branch: branchOf(root), head: headOf(root) };
  const git = countingGit();
  try {
    const { sha } = commitPaths(root, plan);

    assert.match(sha, /^[0-9a-f]{40}$/);
    assert.equal(git.statusCalls(), 2);
  } finally {
    git.restore();
  }
});

test("a commit message of any length reaches git by stdin, never on its command line", () => {
  const root = repoWithOneCommit();
  writeFileSync(join(root, "src.mjs"), "export const a = 3;\n");
  const subject = `docs: ${"widget ".repeat(400_000)}`.trim();

  const { sha } = commitPaths(root, { paths: ["src.mjs"], message: subject, branch: branchOf(root), head: headOf(root) });

  assert.equal(execFileSync("git", ["log", "-1", "--format=%s", sha], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trim(), subject);
});
