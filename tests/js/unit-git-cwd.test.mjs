// Where git runs for the open unit. A unit may live in its own worktree while the root checkout keeps the run state
// (.pairingbuddy/run/unit.json names the worktree). Every git call that acts on the unit's branch runs there: run in the
// root, publish judged "take the base in or not" from the root's HEAD, merge-base and conflicts, not the unit's.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { unitGitCwd } from "../../shared-node/unit-git-cwd.mjs";
import { publishTakeInOf } from "../../shared-node/unit-end.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const runRoot = (t, unit) => {
  const root = mkdtempSync(join(tmpdir(), "pb-unit-git-cwd-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".pairingbuddy", "run"), { recursive: true });
  if (unit !== undefined) writeFileSync(join(root, ".pairingbuddy", "run", "unit.json"), typeof unit === "string" ? unit : JSON.stringify(unit));
  return root;
};

test("the unit's git cwd is the worktree its record names, else the directory given", (t) => {
  assert.equal(unitGitCwd(runRoot(t, { branch: "feat/x", worktree: "/w/feat/x" })), "/w/feat/x");
  const plain = runRoot(t, { branch: "feat/x" });
  assert.equal(unitGitCwd(plain), plain, "a unit opened in the root checkout");
  const none = runRoot(t);
  assert.equal(unitGitCwd(none), none, "no open unit");
  const broken = runRoot(t, "{ not json");
  assert.equal(unitGitCwd(broken), broken, "an unreadable record");
  const blank = runRoot(t, { branch: "feat/x", worktree: "" });
  assert.equal(unitGitCwd(blank), blank, "an empty worktree path");
});

test("publish's take-in decision reads the unit's worktree, not the root checkout", (t) => {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "pb-take-in-tree-")));
  t.after(() => rmSync(top, { recursive: true, force: true }));
  const root = join(top, "root");
  const worktree = join(top, "unit");
  mkdirSync(root);
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git(root, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "t"], ["user.email", "t@t"], ["commit.gpgsign", "false"]]) git(root, "config", k, v);
  writeFileSync(join(root, "shared.txt"), "one\n");
  git(root, "add", ".");
  git(root, "commit", "-q", "-m", "start");
  const start = git(root, "rev-parse", "HEAD");
  // The base moves on: it changes shared.txt, the file the unit changes too.
  git(root, "checkout", "-q", "-b", "upstream");
  writeFileSync(join(root, "shared.txt"), "base\n");
  git(root, "commit", "-q", "-am", "base moves");
  git(root, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(root, "checkout", "-q", "main");
  // The unit, in its own worktree, changes shared.txt; the root checkout stays at the start.
  git(root, "worktree", "add", "-q", "-b", "feat/x", worktree, start);
  writeFileSync(join(worktree, "shared.txt"), "unit\n");
  git(worktree, "commit", "-q", "-am", "unit work");
  const unit = { unit: "x", branch: "feat/x", base: "main", baseSha: start, worktree };
  mkdirSync(join(root, ".pairingbuddy", "run"), { recursive: true });
  writeFileSync(join(root, ".pairingbuddy", "run", "unit.json"), JSON.stringify(unit));

  // Read in the root, nothing of the unit's is there: the base "merges cleanly" and stays out.
  assert.equal(publishTakeInOf(root, unit).take, true, "the base changes the unit's file and would conflict with the unit's branch, so it comes in");
});

// The modules whose git calls act on the unit's branch. Each git process they start takes its cwd from unitGitCwd, so a
// unit in a worktree is read and changed there; the only exceptions are named with the reason.
const UNIT_GIT_FILES = ["cli/pb.mjs", ...["unit-end", "checkpoint", "rollback", "attempt-start", "auto-loop", "leftovers", "stage-inputs", "park-route", "pr-lint-run", "preconditions", "parked"].map((name) => `shared-node/${name}.mjs`)];
const NOT_THE_UNIT = [
  /\["rev-parse", "--show-toplevel"\], \{ cwd: process\.cwd\(\)/, // the checkout the command was started in
];

test("every git call on the unit's branch takes its cwd from unitGitCwd", () => {
  const strays = [];
  for (const file of UNIT_GIT_FILES) {
    readFileSync(join(REPO, file), "utf8").split("\n").forEach((line, i) => {
      const spawnsGit = /\b(?:spawnSync|execFileSync|spawn|execFile)\("git"/.test(line) || /\brun\([^)]*"git"/.test(line);
      const readsHead = /\bheadFromFiles\(/.test(line) && !/import|function headFromFiles/.test(line);
      if (!spawnsGit && !readsHead) return;
      if (/unitGitCwd\(/.test(line) || NOT_THE_UNIT.some((allowed) => allowed.test(line))) return;
      strays.push(`${file}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(strays, [], "git calls that would run in the root checkout instead of the unit's worktree");
});
