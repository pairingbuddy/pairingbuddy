// pb takes a moved base into a branch with commits of its own by a merge, and undoes a rebase that left a recorded commit
// with no match, merging the base in instead (live, 2026-12-16: pb unit status rebased two parked publish units, then
// refused as docs commits had auto-merged differently, and told the session to reset and merge by hand). One run of the
// real CLI over real git per rule; the rules themselves are unit-tested in pushed-take-in and rebase-map.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { env, pb, rebasedUnitRepo } from "./cli-repo-fixture.mjs";

const gitIn = (dir) => (...args) => execFileSync("git", args, { cwd: dir, env: env(), encoding: "utf8" }).trim();
const unitOf = (unitFile) => JSON.parse(readFileSync(unitFile, "utf8"));

test("a unit with recorded commits takes its moved base in by a merge: every recorded commit keeps its sha", () => {
  const { repo, unitFile, oldFirst, oldSecond, newMain } = rebasedUnitRepo({ reconcile: "none" });
  const git = gitIn(repo.dir);

  const said = pb(repo, "unit", "status");

  assert.equal(said.code, 0, `${said.stderr}${said.stdout}`);
  assert.equal(JSON.parse(said.stdout).status, "reconciled");
  assert.equal(git("rev-parse", "HEAD^2"), newMain, "HEAD merges the new base in");
  assert.equal(git("rev-parse", "HEAD^1"), oldSecond, "the branch's own commits are where they were");
  assert.deepEqual(unitOf(unitFile).commits, [oldFirst, oldSecond, git("rev-parse", "HEAD")], "the base merge joins them, as any base merge does");
  assert.equal(unitOf(unitFile).baseSha, newMain);
});

test("a rebase that left a recorded commit unmatched is undone and the base merged in, with no refusal", () => {
  const { repo, unitFile, branch, oldBase, oldFirst, oldSecond, newMain } = rebasedUnitRepo({ reconcile: "none" });
  const git = gitIn(repo.dir);
  // A rebase whose replay of b.txt's commit came out different, as an auto-merge that went another way does.
  git("rebase", "--onto", "origin/main", oldBase, branch, "--exec", "if test -f b.txt; then echo replayed >> b.txt && git commit -qa --amend --no-edit; fi");

  const said = pb(repo, "unit", "status");

  assert.equal(said.code, 0, `${said.stderr}${said.stdout}`);
  const out = JSON.parse(said.stdout);
  assert.equal(out.status, "reconciled");
  assert.match(out.rebaseUndone, /undid it/);
  assert.equal(git("rev-parse", "HEAD^1"), oldSecond, "the head before the rebase is back");
  assert.equal(git("rev-parse", "HEAD^2"), newMain, "the base is merged in");
  assert.deepEqual(unitOf(unitFile).commits, [oldFirst, oldSecond, git("rev-parse", "HEAD")], "the recorded commits are kept, and the base merge joins them");
  assert.equal(git("status", "--porcelain"), "");
});
