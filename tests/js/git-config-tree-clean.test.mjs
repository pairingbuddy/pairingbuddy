import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { env, makeRepo, pb } from "./cli-repo-fixture.mjs";

// Scenario: cli-first-use-and-fixture (CLI level, node:test against the real pb CLI in temp repos from cli-repo-fixture).

test("fixture seed has no worktrees entry and bootstrap keeps the tree clean", () => {
  const repo = makeRepo({ openTask: false, remote: true, staysAtRoot: true });
  const gitignorePath = join(repo.dir, ".gitignore");
  const seedLines = readFileSync(gitignorePath, "utf8").split("\n").map((line) => line.trim());
  assert.equal(
    seedLines.some((line) => /^\/?worktrees\/?$/.test(line)),
    false,
    `the seed .gitignore must not hold a worktrees entry, got ${JSON.stringify(seedLines)}`,
  );

  const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "x");

  assert.equal(opened.code, 0, `pb unit open failed: ${opened.stderr}${opened.stdout}`);
  const status = execFileSync("git", ["status", "--porcelain"], { cwd: repo.dir, env: env(), encoding: "utf8" });
  assert.equal(status.trim(), "", `bootstrap must leave the tree clean, got: ${status}`);
  assert.equal(
    readFileSync(gitignorePath, "utf8").split("\n").map((line) => line.trim()).some((line) => /^\/?worktrees\/?$/.test(line)),
    false,
    "bootstrap must not write a worktrees entry into .gitignore",
  );
});

test("every loadGitConfig caller leaves the tree clean", () => {
  assert.fail("not implemented: every loadGitConfig caller leaves the tree clean");
});
