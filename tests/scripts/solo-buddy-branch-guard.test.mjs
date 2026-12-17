// Tests for scripts/solo-buddy.sh branch guard feature
//
// This module validates that the solo-buddy script exits early with
// an error when invoked on protected branches (main/master) before any
// code execution begins.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { tempDir } from "../helpers/sandbox.mjs";
import { SCRIPT_PATH, scriptContent } from "./solo-script.mjs";

// A temp folder with a fake 'claude' binary that writes its arguments to args.txt and exits 0. If the script
// reaches the fake claude, the branch guard did NOT prevent it.
function fakeClaude(dir) {
  const claudeBin = join(dir, "claude");
  writeFileSync(claudeBin, `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > ${join(dir, "args.txt")}\nexit 0\n`);
  chmodSync(claudeBin, 0o755);
  return dir;
}

// A minimal plan file in dir.
function planFile(dir) {
  const path = join(dir, "plan.md");
  writeFileSync(path, "# My plan");
  return path;
}

// A git repository in dir on the given branch.
function gitRepoOnBranch(dir, branchName) {
  const repo = join(dir, "repo");
  mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-b", branchName], { cwd: repo, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repo });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: repo });
  return repo;
}

// Runs solo-buddy.sh with an optional fake claude folder first on PATH.
function runScript(args, { cwd, binDir = undefined }) {
  const env = { ...process.env };
  if (binDir) env.PATH = `${binDir}:${env.PATH ?? ""}`;
  const result = spawnSync(SCRIPT_PATH, args, { encoding: "utf8", env, cwd });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

// Scenario: branch-guard-protection
// The script refuses to run on main/master branches to prevent accidental pushes

test("exits nonzero on main", (t) => {
  // the guard must stop the script from running on the main branch, exiting at once with a non-zero status
  const dir = tempDir(t, "branch-guard-");
  const repo = gitRepoOnBranch(dir, "main");

  const result = runScript([planFile(dir)], { cwd: repo, binDir: fakeClaude(dir) });

  assert.notEqual(result.status, 0, `Script should exit with non-zero on main branch, but exited with ${result.status}`);
});

test("exits nonzero on master", (t) => {
  // the guard must also protect the older 'master' branch naming convention
  const dir = tempDir(t, "branch-guard-");
  const repo = gitRepoOnBranch(dir, "master");

  const result = runScript([planFile(dir)], { cwd: repo, binDir: fakeClaude(dir) });

  assert.notEqual(result.status, 0, `Script should exit with non-zero on master branch, but exited with ${result.status}`);
});

test("error message mentions branch", (t) => {
  // the error message must say which branch the user is on, so they can see why the script refused to run
  const dir = tempDir(t, "branch-guard-");
  const repo = gitRepoOnBranch(dir, "main");

  const result = runScript([planFile(dir)], { cwd: repo });

  assert.notEqual(result.status, 0, "Script should exit with non-zero on main");
  const errorOutput = result.stderr + result.stdout;
  assert.ok(
    errorOutput.toLowerCase().includes("main"),
    `Error message should mention 'main' branch name, but got stderr: ${JSON.stringify(result.stderr)}, stdout: ${JSON.stringify(result.stdout)}`,
  );
});

test("continues on feature branch", (t) => {
  // the guard blocks only main/master: any other branch name must proceed, with exit 0 when the fake claude succeeds
  const dir = tempDir(t, "branch-guard-");
  const repo = gitRepoOnBranch(dir, "feature/test");

  const result = runScript([planFile(dir)], { cwd: repo, binDir: fakeClaude(dir) });

  assert.equal(
    result.status,
    0,
    `Script should proceed normally on feature branch, but exited with ${result.status}. stderr: ${JSON.stringify(result.stderr)}`,
  );
});

test("guard before start_renderer", () => {
  // structural: the guard must be checked before start_renderer, to avoid spawning background processes that need
  // cleanup on a protected branch
  const content = scriptContent();

  const guardMatch = /if\s+\[\[.*\$BRANCH.*==.*(?:main|master)/.exec(content);
  const rendererMatch = /start_renderer\s*\(/.exec(content);

  assert.ok(
    guardMatch,
    "Script should have a branch guard checking BRANCH against main/master. Could not find pattern like: if [[ $BRANCH == main || $BRANCH == master ]]",
  );
  assert.ok(rendererMatch, "Script should call start_renderer");
  assert.ok(
    guardMatch.index < rendererMatch.index,
    `Branch guard (at position ${guardMatch.index}) should appear BEFORE start_renderer (at position ${rendererMatch.index}) to avoid spawning background processes on protected branches`,
  );
});
