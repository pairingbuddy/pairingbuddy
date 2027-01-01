// A task that flips an older test's behaviour renames it ("is allowed" becomes "is denied"). Live, T12c2 Task 131
// (2026-12-16): the run stopped "the test list is blocked" with 11 of 15 tests covered. The scenarios named the older tests
// by their names before the task, and one by a table row's label ("a direct old-path Agent call"), which is no test. A
// refactor-tests fix renamed them and declared it, so pb selected them by their new names; but the coverage agent read the
// test list as written (the old names) and reported four gaps, and the placeholders check then wanted the old name for an
// existing row while the coverage check wanted the new one. Now one resolver reads a test before the task and now, the
// agents read the list as pb resolves it, a label is refused where the scenarios are made, and the stale stop clears.
import { startArgs } from "./start-args.mjs";
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { CLI, git, gitEnv, makeRepo, removeTempDirs } from "./real-cli-repo.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";
import { failingBlock } from "../../shared-node/handoffs.mjs";

after(removeTempDirs);

const TASK_DIR = [".pairingbuddy", "run", "task"];
const SCENARIOS_KEY = "code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1";
const listKey = (round) => `code-tdd.create-test-placeholders.-.r${round}.a1`;
const ledgerPathOf = (repo) => join(repo.dir, ...TASK_DIR, "ledger.json");

// pb's answer, whether it took the call or refused it.
function pbCall(repo, ...args) {
  try {
    return { ok: true, out: JSON.parse(execFileSync(process.execPath, [CLI, ...args], { cwd: repo.dir, encoding: "utf8", env: gitEnv(), stdio: ["ignore", "pipe", "pipe"] })) };
  } catch (e) {
    return { ok: false, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
}

const BASE_FILE = [
  "const CALLS = [",
  '  ["a direct call", 1],',
  "];",
  'test("subagent is allowed", () => {',
  "real allowed",
  "});",
  "",
].join("\n");
const HEAD_FILE = [
  'test("subagent is denied", () => {',
  "real denied",
  "});",
  'test("no run state denies a direct call", () => {',
  "real denies",
  "});",
  "",
].join("\n");

const rowOf = (id, name, more = {}) => ({ test_id: id, test_case_id: id, scenario_id: "s1", runner_id: "fake", test_file: "tests/b.mjs", test_function: name, ...more });
const RAW_ROWS = [rowOf("flip", "subagent is allowed", { existing: true }), rowOf("old-path", "a direct call", { existing: true })];
const RENAMED = { flip: [{ test_function: "subagent is denied" }], "old-path": [{ test_function: "no run state denies a direct call" }] };
const closedAs = (name) => ({ selector: { runner_id: "fake", test_file: "tests/b.mjs", test_function: name }, red: { done: true, sha: "x" }, green: { done: true, sha: "y" } });

// The live state: the scenarios name the older test by its name before the task and the label; the first list wrote
// them so; both cycles closed, and a refactor-tests fix renamed both and declared it.
function liveState() {
  const repo = makeRepo({ ids: [], taskType: "new_feature" });
  repo.write("tests/b.mjs", BASE_FILE);
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "an older test and a table");
  const base = git(repo.dir, "rev-parse", "HEAD");
  repo.artifact(SCENARIOS_KEY, { scenarios: [{ scenario_id: "s1", description: "the deny", test_cases: [
    { test_case_id: "flip", description: "the subagent is denied", existing_test: { test_file: "tests/b.mjs", test_function: "subagent is allowed" } },
    { test_case_id: "old-path", description: "no run state denies a direct call", existing_test: { test_file: "tests/b.mjs", test_function: "a direct call" } },
  ] }] });
  repo.artifact(listKey(1), { commit_subject: "list", files_changed: [], tests: RAW_ROWS });
  repo.write("tests/b.mjs", HEAD_FILE);
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "the deny, the tests flipped and renamed");
  updateLedger(ledgerPathOf(repo), (ledger) => ({
    ...ledger,
    tree: { at: {} },
    checkpoints: [{ stage: "code-tdd", attempt: 1, step: "placeholders", key: listKey(1), committed: false, base }],
    tests: { perTest: { flip: closedAs("subagent is denied"), "old-path": closedAs("no run state denies a direct call") }, renamed: RENAMED },
  }));
  return repo;
}

test("real CLI: the coverage loop's test list is taken when the task renamed its older tests, written with the names before the task or now", () => {
  for (const rows of [RAW_ROWS, [rowOf("flip", "subagent is denied", { existing: true }), rowOf("old-path", "no run state denies a direct call", { existing: true })]]) {
    const repo = liveState();
    repo.artifact(listKey(2), { commit_subject: "list", files_changed: [], tests: rows });

    const taken = pbCall(repo, "checkpoint", "--step", "placeholders", "--from", listKey(2));

    assert.equal(taken.ok, true, typeof taken.out === "string" ? taken.out : "");
  }
});

test("real CLI: the agents read the test list as pb resolves it, every declared rename applied", () => {
  const repo = liveState();

  assert.equal(pbCall(repo, "tdd", "state").ok, true);

  const view = JSON.parse(readFileSync(join(repo.dir, ...TASK_DIR, "tests-now.json"), "utf8"));
  assert.deepEqual(view.tests.map(({ test_id: id, test_function: name }) => [id, name]), [["flip", "subagent is denied"], ["old-path", "no run state denies a direct call"]]);
});

// An existing row that names no older test is pb's bookkeeping, never a refusal: RED's "ran no test" check catches a
// wrong name when the test is built.
test("real CLI: an older test that is no test, still to build, is taken: the name is only a table row's label", () => {
  const repo = liveState();
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, tests: { ...ledger.tests, perTest: { flip: ledger.tests.perTest.flip } } }));
  repo.artifact(listKey(2), { commit_subject: "list", files_changed: [], tests: [RAW_ROWS[0], rowOf("old-path", "a direct call", { existing: true })] });
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, tests: { ...ledger.tests, renamed: { flip: RENAMED.flip } } }));

  const taken = pbCall(repo, "checkpoint", "--step", "placeholders", "--from", listKey(2));

  assert.equal(taken.ok, true, String(taken.out));
});

test("real CLI: a blocked test list pb still refuses keeps its stop", () => {
  const repo = liveState();
  repo.artifact(listKey(2), { commit_subject: "list", files_changed: [], tests: [rowOf("dup", "subagent is allowed")] });
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, tests: { ...ledger.tests, perTest: {} }, stop: { reason: "blocked: x", seq: 9, code: "blocked", why: "x", detail: "x", options: ["x"] } }));
  writeFileSync(join(repo.dir, ...TASK_DIR, "last-refusal.json"), JSON.stringify({ stage: "code-tdd", attempt: 1, step: "placeholders", item: null, key: listKey(2), count: 2, text: "x" }));

  pbCall(repo, "status", "--action");

  assert.equal(repo.ledger().stop?.code, "blocked");
});

// Progress rule 2: a row names a test, and where it lives is the tree's fact. Live: tests/test_a.py was renamed to
// tests/test_orders.py in a commit, and the build ran its done rows at the old path and stopped tests-red on all 12. The
// rows follow the renamed file, and the records made on the old one stay theirs, so nothing goes back to its RED.
test("real CLI: a test file renamed in a commit: its rows follow it and keep their records", () => {
  const repo = makeRepo({ ids: [], taskType: "new_feature" });
  repo.write("tests/a.mjs", 'test("orders total", () => {\nreal total\n});\ntest("orders count", () => {\nreal count\n});\n');
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "the orders tests");
  const rows = [rowOf("total", "orders total", { test_file: "tests/a.mjs" }), rowOf("count", "orders count", { test_file: "tests/a.mjs" })];
  repo.artifact(listKey(1), { commit_subject: "list", files_changed: [], tests: rows });
  const closedAt = (name) => ({ ...closedAs(name), selector: { runner_id: "fake", test_file: "tests/a.mjs", test_function: name } });
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, tree: { at: {} }, tests: { perTest: { total: closedAt("orders total"), count: closedAt("orders count") } } }));
  git(repo.dir, "mv", "tests/a.mjs", "tests/orders.mjs");
  git(repo.dir, "commit", "-q", "-m", "refactor: name the orders tests' file for them");

  assert.equal(pbCall(repo, "tdd", "state").ok, true);

  const view = JSON.parse(readFileSync(join(repo.dir, ...TASK_DIR, "tests-now.json"), "utf8"));
  assert.deepEqual(view.tests.map(({ test_id: id, test_file: file }) => [id, file]), [["total", "tests/orders.mjs"], ["count", "tests/orders.mjs"]]);
  assert.deepEqual(repo.ledger().tests.healed ?? [], [], "no record was dropped: the test moved, it did not change");
  assert.equal(repo.ledger().tests.perTest.total.green.done, true);
});

// The same for a row the existing test it names covers (a task with nothing to write): the covering test is read where the
// tree holds it through the one follower, so the move does not read as a placeholder taking its place.
test("real CLI: a covering test's file renamed in a commit: the row it covers keeps its record", () => {
  const repo = makeRepo({ ids: [], taskType: "new_feature" });
  repo.write("tests/a.mjs", 'test("orders total", () => {\nreal total\n});\n');
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "the orders tests");
  repo.artifact(listKey(1), { commit_subject: "list", files_changed: [], tests: [rowOf("total", "orders total", { test_file: "tests/a.mjs" })] });
  const covered = { done: true, guard: "existing", existing: [{ test_file: "tests/a.mjs", test_function: "orders total" }] };
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, tree: { at: {} }, tests: { perTest: { total: { selector: { runner_id: "fake", test_file: "tests/a.mjs", test_function: "orders total" }, covered } } } }));
  git(repo.dir, "mv", "tests/a.mjs", "tests/orders.mjs");
  git(repo.dir, "commit", "-q", "-m", "refactor: name the orders tests' file for them");

  assert.equal(pbCall(repo, "tdd", "state").ok, true);

  assert.deepEqual(repo.ledger().tests.healed ?? [], [], "no record was dropped: the covering test moved, it did not change");
  assert.equal(repo.ledger().tests.perTest.total.covered.done, true);
});

// ---------- where the scenarios are made ----------

function scenariosStage(existingTest) {
  const repo = makeRepo({ ids: [], taskType: "new_feature" });
  repo.write("tests/b.mjs", BASE_FILE);
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "an older test and a table");
  repo.artifact(SCENARIOS_KEY, { scenarios: [{ scenario_id: "s1", description: "the deny", test_cases: [{ test_case_id: "old-path", description: "denied", existing_test: { test_file: "tests/b.mjs", test_function: existingTest } }] }] });
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, stage: { ...ledger.stage, name: "code-scenarios" }, stages: [] }));
  return repo;
}

test("real CLI: an existing_test that names no test is no stop where the scenarios are made", () => {
  const repo = scenariosStage("a direct call");

  const snap = pbCall(repo, "snapshot");
  const finish = pbCall(repo, "stage", "finish");

  assert.equal(snap.ok, true, String(snap.out));
  assert.equal(snap.out.olderTests, undefined);
  assert.doesNotMatch(String(finish.out), /older tests/);
});

// Live, T11w Mend 9 (2026-12-21): a run sent back before #269 carried its failing list in its task, frozen, with a
// describe block and bare duplicates beside the real test. pb works the list out each time it reads it: each real
// failing test once, and none its own existing_test check would refuse, which waits as a doubt for the human at publish.
test("real CLI: a task sent back with an old-format failing list resumes under the current rule", () => {
  const repo = scenariosStage("subagent is allowed");
  const old = ["tests/b.mjs::subagent is allowed", "tests/b.mjs::a direct call", "subagent is allowed", "a direct call"];
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, task: `${ledger.task}\n\n${failingBlock(old)}` }));

  const snap = pbCall(repo, "snapshot");
  const finish = pbCall(repo, "stage", "finish");

  assert.equal(snap.ok, true, String(snap.out));
  assert.deepEqual(snap.out.failing, ["tests/b.mjs::subagent is allowed"]);
  assert.equal(snap.out.olderTests, undefined);
  assert.doesNotMatch(String(finish.out), /do not cover|no tests/);
  assert.match(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8"), /tests\/b\.mjs::a direct call/);
});

// Live, T11w Mend 9 on #271 (2026-12-21): the stage's agents still read the old list in the task beside pb's fresh one.
// The start pb gives hands the task without its frozen list, and the fresh list apart.
test("real CLI: the scenarios stage is started with one failing list, the one pb works out now", () => {
  const repo = scenariosStage("subagent is allowed");
  const old = ["tests/b.mjs::subagent is allowed", "tests/b.mjs::a direct call", "subagent is allowed", "a direct call"];
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, task: `${ledger.task}\n\n${failingBlock(old)}`, stage: { ...ledger.stage, status: "active", runId: null, startedAt: "2026-01-01T00:00:00.000Z" } }));

  const args = startArgs(repo.dir ?? repo, "code-scenarios");

  assert.doesNotMatch(args.task.description, /Failing tests|a direct call/);
  assert.deepEqual(args.failing, ["tests/b.mjs::subagent is allowed"]);
});
