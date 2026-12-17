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
  assert.deepEqual(full.shrink.map(({ kind }) => kind), ["unreached", "lost"]);
  assert.match(full.shrink[0].text, /spec\/b\.test\.mjs/);
  assert.match(full.shrink[1].text, /tests\/b\.mjs/);
  assert.equal(repo.ledger().tests.full.passed, false, "no end reads this run as green");
});
