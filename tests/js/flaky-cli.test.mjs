// pb's own handling of a flaky test, against the real CLI: a failing full suite runs its failing checks once more on the
// same tree; what passed the second time is listed as flaky, not counted. Live case: four publish tests failed and then
// passed on pb's own build branch, and the run could not tell a real break from a flaky one.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { CLI, gitEnv, makeRepo, removeTempDirs, rootOf } from "./real-cli-repo.mjs";

after(removeTempDirs);

// Each full run of the stand-in runner is one line of its log.
const fullRuns = (repo) => readFileSync(join(repo.dir, ".git", "test-runs.log"), "utf8").split("\n").filter((line) => line !== "").length;

// A repo with an older test file beside the task's.
function repoWithOlderTest(outcomes) {
  const repo = makeRepo();
  repo.write("tests/b.mjs", "older\n");
  repo.outcomes({ marks: true, ...outcomes });
  return repo;
}
const testFull = (repo) => JSON.parse(execFileSync(process.execPath, [CLI, "test", "--full"], { cwd: rootOf(repo), encoding: "utf8", env: gitEnv() }));

test("a test that fails and then passes on the same tree is flaky: the full suite is green and lists it", () => {
  const repo = repoWithOlderTest({ "tests/a.mjs::t0": 0, flips: ["tests/b.mjs::older"] });
  const printed = testFull(repo);
  assert.equal(printed.passed, true, JSON.stringify(printed));
  assert.deepEqual(printed.runs[0].flaky, ["✖ tests/b.mjs::older"]);
  assert.equal(fullRuns(repo), 2, "the failing check ran once more");
  assert.deepEqual(repo.ledger().tests.full.runs[0].flaky, ["✖ tests/b.mjs::older"], "the ledger keeps it for the gate and the report");
});

test("a real failure beside a flaky one keeps the suite red, counting only the real one", () => {
  const repo = repoWithOlderTest({ "tests/a.mjs::t0": 1, flips: ["tests/b.mjs::older"] });
  const printed = testFull(repo);
  assert.equal(printed.passed, false);
  assert.deepEqual(printed.runs[0].failures, ["✖ tests/a.mjs::t0"]);
  assert.deepEqual(printed.runs[0].flaky, ["✖ tests/b.mjs::older"]);
});

test("a green full suite runs once", () => {
  const repo = repoWithOlderTest({ "tests/a.mjs::t0": 0 });
  assert.equal(testFull(repo).passed, true);
  assert.equal(fullRuns(repo), 1);
});
