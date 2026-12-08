// pb's check of a step's dependents runs a suite wrapper's file without the wrapper: its other tests by name. A step that
// touched tests/js_suite.py reran the whole JS suite through tests/test_js_suite.py's shard tests (#146), about 7 minutes
// on this repo, though the files they run are pb's to run directly when they reach the change. Against the real pb CLI.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";

import { git, makeRepo, removeTempDirs, row, runsOf } from "./real-cli-repo.mjs";
import { pb } from "./built-then-broken.mjs";

after(removeTempDirs);

const LIST = 'export const LISTED = ["tests/a.mjs", "tests/b.mjs"];\n';
const WRAPPER = [
  'import { spawnSync } from "node:child_process";',
  'import { LISTED } from "./list.mjs";',
  'test("runs_all", () => {',
  '  spawnSync(process.execPath, ["--test", ...LISTED]);',
  "});",
  'test("list_ok", () => {',
  "  assert.ok(LISTED.length > 0);",
  "});",
  "",
].join("\n");

function repoWithWrapper(config = {}) {
  const repo = makeRepo({ config });
  repo.write("tests/list.mjs", LIST);
  repo.write("tests/wrap.mjs", WRAPPER);
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "a suite list and a test that runs it");
  repo.outcomes({ "tests/a.mjs::t0": 1, "tests/a.mjs::t1": 1, "tests/wrap.mjs::runs_all": 0, "tests/wrap.mjs::list_ok": 0 });
  return repo;
}

// The placeholders step writes its placeholders and changes the shared suite list too.
function placeholdersTouchingTheList(repo) {
  repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
  repo.write("tests/list.mjs", 'export const LISTED = ["tests/a.mjs", "tests/b.mjs", "tests/c.mjs"];\n');
  const key = "code-tdd.create-test-placeholders.-.r1.a1";
  repo.artifact(key, { commit_subject: "add placeholders", files_changed: ["tests/a.mjs", "tests/list.mjs"], tests: [row("t0"), row("t1")] });
  return pb(repo, "checkpoint", "--step", "placeholders", "--from", key);
}

test("real CLI: a step that changes a suite list runs the wrapper file's other tests by name, and not the wrapper", () => {
  const repo = repoWithWrapper();

  const done = placeholdersTouchingTheList(repo);

  assert.equal(done.committed, true);
  const runs = runsOf(repo);
  assert.ok(runs.includes("tests/wrap.mjs::list_ok"), `the file's other test ran by name: ${JSON.stringify(runs)}`);
  assert.ok(!runs.some((run) => run === "tests/wrap.mjs" || run.includes("runs_all")), `neither the wrapper nor its whole file ran: ${JSON.stringify(runs)}`);
  assert.deepEqual(repo.ledger().tests.shared.wrappersSkipped, [{ file: "tests/wrap.mjs", wrappers: ["runs_all"] }]);
});

test("real CLI: test-config's wrapper_tests can say a test is never a wrapper, and then its whole file runs", () => {
  const repo = repoWithWrapper({ wrapper_tests: { "tests/wrap.mjs::runs_all": false } });

  placeholdersTouchingTheList(repo);

  const runs = runsOf(repo);
  assert.ok(runs.some((run) => run.split(" ").includes("tests/wrap.mjs")), `the whole file ran: ${JSON.stringify(runs)}`);
  assert.equal(repo.ledger().tests.shared.wrappersSkipped, undefined);
});

test("real CLI: a failing non-wrapper test in the wrapper's file still refuses the step", () => {
  const repo = repoWithWrapper();
  repo.outcomes({ "tests/a.mjs::t0": 1, "tests/a.mjs::t1": 1, "tests/wrap.mjs::runs_all": 0, "tests/wrap.mjs::list_ok": 1 });

  assert.throws(() => placeholdersTouchingTheList(repo), (e) => /tests\/wrap\.mjs::list_ok/.test(String(e.stderr)));
  assert.equal(git(repo.dir, "log", "-1", "--format=%s"), "a suite list and a test that runs it", "nothing was committed");
});
