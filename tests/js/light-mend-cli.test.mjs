// The light route through the real CLI, over real git (the rule: light-mend.test.mjs). A Mend whose conflict is prose only
// opens on it: the session resolves the markers inside the run, pb commits them, and the only stage is the final check.
// A code conflict opens on the full route. A red suite at the final check hands the task to the full route.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readLedger, updateLedger } from "../../shared-node/ledger.mjs";
import { failingIdsInTask } from "../../shared-node/handoffs.mjs";
import { conflictMendTask, conflictNeedingTask, conflictsLeft } from "../../shared-node/unit-end.mjs";
import { env, makeRepo, pb, pushFromSecondClone } from "./cli-repo-fixture.mjs";

const outputOf = (result) => result.stderr + result.stdout;
const unitPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "unit.json");
const ledgerPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
const readUnit = (repo) => JSON.parse(readFileSync(unitPath(repo), "utf8"));
const git = (repo, ...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
const ok = (result) => {
  assert.equal(result.code, 0, outputOf(result));
  return JSON.parse(result.stdout);
};
const action = (repo) => ok(pb(repo, "status", "--action")).action;
// The unit's one Mend task ended at HEAD, as pb task end records it: the step that declares its merge resolved.
const endMend = (repo) => {
  const unit = readUnit(repo);
  const mend = { title: conflictMendTask("x", 1, unit.mergeConflicts.at(-1)).title, headSha: git(repo, "rev-parse", "HEAD") };
  writeFileSync(unitPath(repo), `${JSON.stringify({ ...unit, tasks: [...unit.tasks, mend] }, null, 2)}\n`);
};

// A chore unit with one finished task that wrote `file`; origin/main then wrote it too, and pb unit status merged it in
// with the conflict left marked.
function unitWithConflictIn(file) {
  const repo = makeRepo({ openTask: false, remote: true });
  ok(pb(repo, "unit", "open", "--type", "chore", "--slug", "x"));
  writeFileSync(join(repo.dir, "fake.mjs"), "process.exit(0);\n");
  writeFileSync(join(repo.dir, file), "ours\n");
  git(repo, "add", "fake.mjs", file);
  git(repo, "commit", "-q", "-m", "first task");
  const own = git(repo, "rev-parse", "HEAD");
  const task = { title: "first", stages: [], gateSources: {}, lenses: {}, headSha: own, reportSummary: null, blocking: [], attempts: {}, lessons: [], spend: null, fullSuite: { passed: true, head: own } };
  writeFileSync(unitPath(repo), `${JSON.stringify({ ...readUnit(repo), tasks: [task], commits: [own] }, null, 2)}\n`);
  pushFromSecondClone(repo, file);
  assert.deepEqual(ok(pb(repo, "unit", "status")).conflictsLeft, [file]);
  return repo;
}

test("a prose-only conflict's Mend opens on the light route: resolved in the run, committed by pb, then only the final check", () => {
  const repo = unitWithConflictIn("README.md");

  ok(pb(repo, "run", "open", "--kind", "code"));

  assert.equal(readLedger(ledgerPath(repo)).taskType, "conflict_mend");
  assert.match(action(repo), /inside this run/);
  writeFileSync(join(repo.dir, "README.md"), "ours and theirs\n");
  ok(pb(repo, "unit", "status"));
  assert.match(git(repo, "log", "-1", "--format=%s"), /^fix: Resolve the conflicts the base merge left at /);
  const next = action(repo);
  assert.match(next, /mend-safety-net/, next);
  assert.doesNotMatch(next, /intake|code-scenarios|code-tdd/, next);
});

test("a code conflict's Mend opens on the code mend route: pb types it, then only the safety net", () => {
  const repo = unitWithConflictIn("app.mjs");

  ok(pb(repo, "run", "open", "--kind", "code"));

  assert.equal(readLedger(ledgerPath(repo)).taskType, "code_mend");
  writeFileSync(join(repo.dir, "app.mjs"), "ours and theirs\n");
  ok(pb(repo, "unit", "status"));
  const next = action(repo);
  assert.match(next, /code-safety-net/, next);
  assert.doesNotMatch(next, /intake|code-scenarios|code-tdd/, next);
});

test("a run that waits at G:type on a code conflict's Mend goes on along the code mend route, with no answer asked", () => {
  const repo = unitWithConflictIn("app.mjs");
  ok(pb(repo, "run", "open", "--kind", "code"));
  // As a run opened before pb pinned a Mend's type stands: classified unsure, its G:type question waiting on the human.
  updateLedger(ledgerPath(repo), (ledger) => ({ ...ledger, taskType: "refactoring", stages: [{ name: "intake", status: "done", attempt: 1 }], stage: { name: "intake", status: "done", runId: "wf-1", attempt: 1 }, needsHuman: { gate: "G:type", reason: "the classifier is unsure", seq: ledger.seq + 1 } }));

  ok(pb(repo, "unit", "status"));

  const ledger = readLedger(ledgerPath(repo));
  assert.equal(ledger.taskType, "code_mend");
  assert.equal(ledger.needsHuman, null);
});

// Its merge is open until this Mend ends (conflictsLeft), so the Mend is never moved onto the newer merge, which gets its own.
test("a running Mend keeps the merge it was opened for while a newer merge marks more: the newer merge needs its own Mend", () => {
  const repo = unitWithConflictIn("README.md");
  ok(pb(repo, "run", "open", "--kind", "code"));
  const opened = readLedger(ledgerPath(repo)).task;
  writeFileSync(join(repo.dir, "app.mjs"), "<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> origin/main\n");
  git(repo, "add", "app.mjs");
  git(repo, "commit", "-q", "--no-verify", "-m", "merge again with conflicts marked");
  const sha = git(repo, "rev-parse", "HEAD");
  const unit = readUnit(repo);
  writeFileSync(unitPath(repo), JSON.stringify({ ...unit, mergeConflicts: [...unit.mergeConflicts, { sha, target: "origin/main", files: ["README.md", "app.mjs"] }] }));

  pb(repo, "unit", "status");

  const ledger = readLedger(ledgerPath(repo));
  assert.equal(ledger.task, opened);
  assert.equal(conflictNeedingTask(repo.dir, readUnit(repo), [{ title: opened.split("\n\n")[0], checked: false }])?.sha, sha);
});

test("a red full suite at the light route's final check hands the task to the full route, starting at intake", () => {
  const repo = unitWithConflictIn("README.md");
  ok(pb(repo, "run", "open", "--kind", "code"));
  writeFileSync(join(repo.dir, "README.md"), "ours and theirs\n");
  ok(pb(repo, "unit", "status"));
  updateLedger(ledgerPath(repo), (ledger) => ({
    ...ledger,
    stage: { name: "mend-safety-net", status: "active", runId: "wf-1", attempt: 1, startedAt: new Date().toISOString() },
    tests: { ...ledger.tests, full: { stage: "mend-safety-net", attempt: 1, passed: false, head: git(repo, "rev-parse", "HEAD"), runs: [{ runner: "fake", exitCode: 1, failures: ["t1"] }] } },
  }));

  const back = ok(pb(repo, "stage", "back"));

  assert.equal(back.to, "intake");
  const ledger = readLedger(ledgerPath(repo));
  assert.equal(ledger.taskType, null);
  assert.equal(ledger.stage.status, "failed");
  assert.match(ledger.task, /Type: bug_fix \(pb's own:/, "a red suite is a bug to fix: intake classifies nothing");
  assert.match(action(repo), /intake/);
});

test("a red full suite at the code mend route's safety net goes to the fixer first, then to the full route as a bug fix", () => {
  const repo = unitWithConflictIn("app.mjs");
  ok(pb(repo, "run", "open", "--kind", "code"));
  writeFileSync(join(repo.dir, "app.mjs"), "ours and theirs\n");
  ok(pb(repo, "unit", "status"));
  const redAt = (attempt) => (ledger) => ({
    ...ledger,
    stage: { name: "code-safety-net", status: "active", runId: "wf-1", attempt, startedAt: new Date().toISOString() },
    tests: { ...ledger.tests, full: { stage: "code-safety-net", attempt, passed: false, head: git(repo, "rev-parse", "HEAD"), runs: [{ runner: "fake", exitCode: 1, failures: ["FAILED tests/test_hooks.py::test_hook_absent", "FAILED tests/test_js_suite.py::test_js_passes"], nested: ["FAILED tests/js/a.test.mjs:", "not ok 2 - a case"], wrappers: ["test_js_passes"] }] } },
  });
  updateLedger(ledgerPath(repo), redAt(1));
  assert.equal(ok(pb(repo, "stage", "back")).route, "fix-first", "a Mend's red goes to the fixer first");
  // The fixer did not turn it green: the same red at the same HEAD.
  updateLedger(ledgerPath(repo), redAt(2));

  const back = ok(pb(repo, "stage", "back"));

  assert.equal(back.to, "intake");
  const ledger = readLedger(ledgerPath(repo));
  assert.equal(ledger.taskType, null);
  assert.match(ledger.task, /Type: bug_fix \(pb's own:/);
  assert.deepEqual(failingIdsInTask(ledger.task), ["tests/test_hooks.py::test_hook_absent", "tests/js/a.test.mjs::a case"], "the failing tests go on by exact id, the inner JS one too");
  pb(repo, "unit", "status");
  assert.equal(readLedger(ledgerPath(repo)).taskType, null, "a run sent back on is never put back on the Mend route");
});

test("a file the unit deleted that the base changed stays open until its Mend task ends", () => {
  const repo = makeRepo({ openTask: false, remote: true });
  writeFileSync(join(repo.dir, "hook.mjs"), "old\n");
  git(repo, "add", "hook.mjs");
  git(repo, "commit", "-q", "-m", "a hook");
  git(repo, "push", "-q", "origin", "main");
  ok(pb(repo, "unit", "open", "--type", "chore", "--slug", "x"));
  writeFileSync(join(repo.dir, "fake.mjs"), "process.exit(0);\n");
  git(repo, "add", "fake.mjs");
  git(repo, "rm", "-q", "hook.mjs");
  git(repo, "commit", "-q", "-m", "drop the hook");
  const own = git(repo, "rev-parse", "HEAD");
  const task = { title: "first", stages: [], gateSources: {}, lenses: {}, headSha: own, reportSummary: null, blocking: [], attempts: {}, lessons: [], spend: null, fullSuite: { passed: true, head: own } };
  writeFileSync(unitPath(repo), `${JSON.stringify({ ...readUnit(repo), tasks: [task], commits: [own] }, null, 2)}\n`);
  pushFromSecondClone(repo, "hook.mjs", "changed by the base\n");

  assert.deepEqual(ok(pb(repo, "unit", "status")).conflictsLeft, ["hook.mjs"], "the deletion undone is a conflict for the Mend");

  git(repo, "rm", "-q", "hook.mjs");
  git(repo, "commit", "-q", "-m", "mend: delete the hook again");
  assert.deepEqual(conflictsLeft(repo.dir, readUnit(repo)).flatMap(({ files }) => files), ["hook.mjs"], "a commit declares nothing: the Mend has not ended");
  endMend(repo);
  assert.deepEqual(conflictsLeft(repo.dir, readUnit(repo)), [], "its Mend ended, it is mended");
});

test("a test file the base deleted that the unit changed is a conflict the Mend is handed, never kept silently", () => {
  const repo = makeRepo({ openTask: false, remote: true });
  mkdirSync(join(repo.dir, "tests"), { recursive: true });
  writeFileSync(join(repo.dir, "tests", "test_a.py"), "def test_orders(): pass\n");
  git(repo, "add", "tests/test_a.py");
  git(repo, "commit", "-q", "-m", "an orders test");
  git(repo, "push", "-q", "origin", "main");
  ok(pb(repo, "unit", "open", "--type", "chore", "--slug", "x"));
  writeFileSync(join(repo.dir, "fake.mjs"), "process.exit(0);\n");
  writeFileSync(join(repo.dir, "tests", "test_a.py"), "def test_orders_total(): pass\n");
  git(repo, "add", "fake.mjs", "tests/test_a.py");
  git(repo, "commit", "-q", "-m", "change the orders test");
  const own = git(repo, "rev-parse", "HEAD");
  const task = { title: "first", stages: [], gateSources: {}, lenses: {}, headSha: own, reportSummary: null, blocking: [], attempts: {}, lessons: [], spend: null, fullSuite: { passed: true, head: own } };
  writeFileSync(unitPath(repo), `${JSON.stringify({ ...readUnit(repo), tasks: [task], commits: [own] }, null, 2)}\n`);
  pushFromSecondClone(repo, "tests/test_a.py", null);

  assert.deepEqual(ok(pb(repo, "unit", "status")).conflictsLeft, ["tests/test_a.py"], "the base's deletion undone is a conflict for the Mend");
  const [merge] = conflictsLeft(repo.dir, readUnit(repo));
  assert.deepEqual([merge.files, merge.unmarked], [["tests/test_a.py"], ["tests/test_a.py"]]);
  assert.match(conflictMendTask("x", 1, merge).text, /tests\/test_a\.py/, "the Mend is handed the path");

  git(repo, "rm", "-q", "tests/test_a.py");
  git(repo, "commit", "-q", "-m", "mend: delete the orders test as the base has it");
  endMend(repo);
  assert.deepEqual(conflictsLeft(repo.dir, readUnit(repo)), [], "deleted as the base has it and its Mend ended, it is mended");
});

// A conflict is closed by its Mend task ending, not by one outcome or a commit: the unit's copy kept is a resolution too.
test("a test file the base deleted that the Mend keeps is closed when the Mend ends, with no empty commit for it", () => {
  const repo = makeRepo({ openTask: false, remote: true });
  mkdirSync(join(repo.dir, "tests"), { recursive: true });
  writeFileSync(join(repo.dir, "tests", "test_a.py"), "def test_orders(): pass\n");
  git(repo, "add", "tests/test_a.py");
  git(repo, "commit", "-q", "-m", "an orders test");
  git(repo, "push", "-q", "origin", "main");
  ok(pb(repo, "unit", "open", "--type", "chore", "--slug", "x"));
  writeFileSync(join(repo.dir, "fake.mjs"), "process.exit(0);\n");
  writeFileSync(join(repo.dir, "tests", "test_a.py"), "def test_orders_total(): pass\n");
  git(repo, "add", "fake.mjs", "tests/test_a.py");
  git(repo, "commit", "-q", "-m", "change the orders test");
  const own = git(repo, "rev-parse", "HEAD");
  const task = { title: "first", stages: [], gateSources: {}, lenses: {}, headSha: own, reportSummary: null, blocking: [], attempts: {}, lessons: [], spend: null, fullSuite: { passed: true, head: own } };
  writeFileSync(unitPath(repo), `${JSON.stringify({ ...readUnit(repo), tasks: [task], commits: [own] }, null, 2)}\n`);
  pushFromSecondClone(repo, "tests/test_a.py", null);
  assert.deepEqual(ok(pb(repo, "unit", "status")).conflictsLeft, ["tests/test_a.py"]);
  ok(pb(repo, "run", "open", "--kind", "code"));
  const merged = git(repo, "rev-parse", "HEAD");
  assert.doesNotMatch(action(repo), /inside this run/, "no marker to resolve in place: the Mend's own stages judge the file");

  ok(pb(repo, "unit", "status"));

  assert.equal(git(repo, "rev-parse", "HEAD"), merged, "nothing changed, so pb makes no commit");
  assert.deepEqual(conflictsLeft(repo.dir, readUnit(repo)).flatMap(({ files }) => files), ["tests/test_a.py"], "open until its Mend ends");
  endMend(repo);
  assert.equal(readFileSync(join(repo.dir, "tests", "test_a.py"), "utf8"), "def test_orders_total(): pass\n", "the unit's copy is kept");
  assert.deepEqual(conflictsLeft(repo.dir, readUnit(repo)), [], "kept and its Mend ended, it is mended");
});

// Every unmerged entry git reports is a conflict the Mend gets, whatever its code: a rename on both sides leaves the unit's
// new path "AU" with no marker in it.
test("a file git leaves added by us (AU) with no marker is recorded and handed to the Mend", () => {
  const repo = makeRepo({ openTask: false, remote: true });
  writeFileSync(join(repo.dir, "orders.txt"), "widget\norders\ntotal\n");
  git(repo, "add", "orders.txt");
  git(repo, "commit", "-q", "-m", "orders");
  git(repo, "push", "-q", "origin", "main");
  ok(pb(repo, "unit", "open", "--type", "chore", "--slug", "x"));
  writeFileSync(join(repo.dir, "fake.mjs"), "process.exit(0);\n");
  git(repo, "add", "fake.mjs");
  git(repo, "mv", "orders.txt", "orders-v2.txt");
  git(repo, "commit", "-q", "-m", "rename the orders");
  const own = git(repo, "rev-parse", "HEAD");
  const task = { title: "first", stages: [], gateSources: {}, lenses: {}, headSha: own, reportSummary: null, blocking: [], attempts: {}, lessons: [], spend: null, fullSuite: { passed: true, head: own } };
  writeFileSync(unitPath(repo), `${JSON.stringify({ ...readUnit(repo), tasks: [task], commits: [own] }, null, 2)}\n`);
  pushFromSecondClone(repo, "orders.txt", null);
  pushFromSecondClone(repo, "orders-new.txt", "widget\norders\ntotal\n");

  assert.deepEqual(ok(pb(repo, "unit", "status")).conflictsLeft, ["orders-v2.txt"], "the AU path is a conflict for the Mend");
  const [merge] = conflictsLeft(repo.dir, readUnit(repo));
  assert.match(conflictMendTask("x", 1, merge).text, /orders-v2\.txt/, "the Mend is handed the path");
});

test("a run that ends with a generator's current outputs left alone commits them for the unit instead of putting them away", () => {
  const repo = unitWithConflictIn("app.mjs");
  ok(pb(repo, "run", "open", "--kind", "code"));
  writeFileSync(join(repo.dir, ".pairingbuddy", "git-config.json"), JSON.stringify({ generated: [{ command: "node build.mjs", check: "node -e process.exit(0)", outputs: ["bundle-*.js"] }] }));
  writeFileSync(join(repo.dir, "bundle-a.js"), "rebuilt\n");

  const ended = ok(pb(repo, "run", "end"));

  assert.equal(ended.putAway, undefined, JSON.stringify(ended));
  assert.match(git(repo, "log", "-1", "--format=%s"), /^chore: rebuild bundle-a\.js$/);
  assert.ok(readUnit(repo).commits.includes(git(repo, "rev-parse", "HEAD")), "the commit is the unit's, so it goes out with it");
});

test("pb stage back at the light route's final check with a green suite has nothing to send back", () => {
  const repo = unitWithConflictIn("README.md");
  ok(pb(repo, "run", "open", "--kind", "code"));
  updateLedger(ledgerPath(repo), (ledger) => ({ ...ledger, stage: { name: "mend-safety-net", status: "active", runId: "wf-1", attempt: 1, startedAt: new Date().toISOString() } }));

  const back = pb(repo, "stage", "back");

  assert.equal(back.code, 1, outputOf(back));
  assert.equal(readLedger(ledgerPath(repo)).taskType, "conflict_mend");
});
