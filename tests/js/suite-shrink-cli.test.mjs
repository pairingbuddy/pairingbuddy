// The wiring of the shrink rule (suite-shrink.mjs) against the real CLI: pb test --baseline keeps the suite's reach, and a
// later pb test --full that lost a test file and added one no runner reaches does not pass, naming both. Live, plan task
// 132a (2026-12-17): 43 test files left the suite and every end passed.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { CLI, git, gitEnv, makeRepo, removeTempDirs } from "./real-cli-repo.mjs";
import { writeLedger } from "../../shared-node/ledger.mjs";

after(removeTempDirs);

const pbTest = (repo, flag) => JSON.parse(execFileSync(process.execPath, [CLI, "test", flag], { cwd: repo.dir, encoding: "utf8", env: gitEnv() }));

test("a full run that lost a test file and left a new one out of every runner's reach does not pass, and says which", () => {
  const repo = makeRepo();
  repo.write("tests/b.mjs", "older\n");
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "an older test");
  repo.outcomes({ marks: true, "tests/a.mjs::t0": 0 });
  assert.equal(pbTest(repo, "--baseline").passed, true);
  assert.ok(repo.ledger().tests.baseline.reach.reached.includes("tests/b.mjs"), "the baseline keeps the reach");

  rmSync(join(repo.dir, "tests", "b.mjs"));
  mkdirSync(join(repo.dir, "spec"));
  repo.write("spec/b.test.mjs", "ported\n");
  const full = pbTest(repo, "--full");

  assert.equal(full.passed, false, JSON.stringify(full));
  assert.deepEqual(full.shrink.map(({ kind }) => kind), ["unreached"]);
  assert.match(full.shrink[0].text, /spec\/b\.test\.mjs/);
  assert.deepEqual(full.shrank.map(({ kind }) => kind), ["lost"], "the loss is kept beside it, a doubt for G:publish");
  assert.match(full.shrank[0].text, /tests\/b\.mjs/);
  assert.equal(repo.ledger().tests.full.passed, false, "no end reads this run as green");
});

// Whatever the task text says, only the human's G:publish answer settles a smaller suite: the run stays green.
test("a full run that lost a test file passes, and keeps the loss as a doubt for G:publish", () => {
  const repo = makeRepo();
  repo.write("tests/b.mjs", "older\n");
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "an older test");
  repo.outcomes({ marks: true, "tests/a.mjs::t0": 0 });
  assert.equal(pbTest(repo, "--baseline").passed, true);

  rmSync(join(repo.dir, "tests", "b.mjs"));
  const full = pbTest(repo, "--full");

  assert.equal(full.passed, true, JSON.stringify(full));
  assert.equal(full.shrink, undefined);
  assert.deepEqual(full.shrank.map(({ kind }) => kind), ["lost"]);
});

// Only the human removes tests: a test they cut (pb human cut-test) names its file, and that file's loss is no shrink.
test("a test file whose test the human cut is no loss: the full run passes", () => {
  const repo = makeRepo();
  repo.write("tests/b.mjs", "stale\n");
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "a stale test");
  repo.outcomes({ marks: true, "tests/a.mjs::t0": 0 });
  assert.equal(pbTest(repo, "--baseline").passed, true);
  const ledger = repo.ledger();
  writeLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), { ...ledger, tests: { ...ledger.tests, cut: [{ id: "stale", selector: { runner_id: "fake", test_file: "tests/b.mjs", test_function: "stale" }, reason: "stale", by: "human" }] } });

  rmSync(join(repo.dir, "tests", "b.mjs"));
  const full = pbTest(repo, "--full");

  assert.equal(full.passed, true, JSON.stringify(full));
});

// Live, 2026-12-17: Mends 3 and 4 of PR 159 took their baseline on the conflicted merge, the tests it broke were excused
// as already failing, and both full suites passed while the unit's side was red.
test("a baseline past a base merge on a unit green before it excuses nothing: the merge's red test fails the full run", () => {
  const repo = makeRepo();
  const green = git(repo.dir, "rev-parse", "HEAD");
  git(repo.dir, "checkout", "-q", "-b", "base");
  repo.write("tests/c.mjs", "from the base\n");
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "the base moves");
  git(repo.dir, "checkout", "-q", "feature");
  git(repo.dir, "merge", "-q", "--no-ff", "--no-edit", "base");
  const merge = git(repo.dir, "rev-parse", "HEAD");
  repo.write(".pairingbuddy/run/unit.json", JSON.stringify({ branch: "feature", baseSha: green, tasks: [{ title: "Task 1", headSha: green, fullSuite: { passed: true, head: green } }], baseMerges: [{ sha: merge, resolved: [] }] }));
  repo.outcomes({ marks: true, "tests/a.mjs::t0": 0, "tests/c.mjs::t9": 1 });

  const baseline = pbTest(repo, "--baseline");
  assert.equal(repo.ledger().tests.baseline.greenBefore, green, JSON.stringify(baseline));
  assert.deepEqual(baseline.alreadyFailing, [], "the merge's failure is the task's, not already failing");
  const full = pbTest(repo, "--full");
  assert.equal(full.passed, false, JSON.stringify(full));
});
