// Task 31: pb task end. Every test drives the real CLI, and the real gate where it matters, as subprocesses in a temp
// git repo with a real ledger.
//
// Output contract: a task that ends prints one JSON object with ok: true and exits 0. A refusal exits 1, prints nothing
// to stdout and changes nothing. Bad arguments exit 2.
import { startArgs } from "./start-args.mjs";
import { STALL_AFTER } from "../../shared-node/limits.mjs";
import "./isolated-tmpdir.mjs";
import { withIntake } from "./ledger-fixture.mjs";
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { readRun } from "../../shared-node/next-action.mjs";
import { COMMIT_FAILED, HUMAN_STOPPED } from "../../shared-node/verbs.mjs";
import { ignorePlan, makeRepo as makeRepoWithRemote, recordCleanLensReturns } from "./cli-repo-fixture.mjs";
import { readUnitRecord, unitFile } from "./publish-fixture.mjs";
import { seededDir } from "./cli-repo-fixture.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const CONFIG = "code-config";
const NET = "code-safety-net";
const GATE = "G:task-end";
const ISOLATED_GIT = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const TEST_CONFIG = { source_directory: ".", runners: { fake: { name: "fake", command: "node fake.mjs", test_directory: "tests", file_pattern: "*.mjs", run_args: [] } }, default_runner: "fake" };
const IN_PARALLEL = { concurrency: 8 };

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function makeDir(prefix) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

const NO_HOME = makeDir("pb-no-home-");
const env = (extra = {}) => ({ ...process.env, ...ISOLATED_GIT, HOME: NO_HOME, XDG_CONFIG_HOME: NO_HOME, CLAUDE_PLUGIN_ROOT: ROOT, ...extra });
const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: env(), stdio: ["ignore", "pipe", "pipe"] }).trim();

const DONE_STAGES = [{ name: CONFIG, status: "done", attempt: 1 }, { name: NET, status: "done", attempt: 1 }];
const FINISHED = {
  stage: { name: NET, status: "done", runId: "wf_2", attempt: 1, startedAt: null },
  stages: DONE_STAGES,
  gates: { [GATE]: { source: "auto" } },
};

// configGlobs: the config_globs written to git-config.json; a config_change task may end only on files they cover.
// untracked: files written after the seed commit, git ignoring each (a plan lives so, as docs/plans/ does).
// fullRun: a green full suite is recorded at the seed commit, as the safety net records one before the task can end (H3).
function makeRepo({ ledger = FINISHED, tracked = {}, untracked = {}, ignored = ".pairingbuddy/\n", configGlobs = ["**"], fullRun = true } = {}) {
  // The seed commit is built with git once per tracked, ignored and untracked set, then copied.
  const dir = seededDir(JSON.stringify({ ignored, tracked, untracked: Object.keys(untracked) }), (seed) => {
    git(seed, "init", "-q", "-b", "feature");
    git(seed, "config", "user.name", "Test");
    git(seed, "config", "user.email", "test@example.com");
    writeFileSync(join(seed, ".gitignore"), ignored);
    writeFileSync(join(seed, "a.txt"), "a\n");
    writeFileSync(join(seed, "fake.mjs"), "");
    for (const [path, text] of Object.entries(tracked)) writeFileSync(join(seed, path), text);
    for (const path of Object.keys(untracked)) writeFileSync(join(seed, ".gitignore"), `${readFileSync(join(seed, ".gitignore"), "utf8")}${path}\n`);
    git(seed, "add", "-A");
    git(seed, "commit", "-q", "-m", "seed");
  });
  for (const [path, text] of Object.entries(untracked)) writeFileSync(join(dir, path), text);
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "run", ".gitignore"), "*\n");
  const configText = JSON.stringify(TEST_CONFIG);
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), configText);
  writeFileSync(join(dir, ".pairingbuddy", "human-guidance.json"), "{}\n");
  if (configGlobs) writeFileSync(join(dir, ".pairingbuddy", "git-config.json"), JSON.stringify({ config_globs: configGlobs }));
  const ledgerPath = join(taskDir, "ledger.json");
  writeLedger(ledgerPath, withIntake({
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType: "config_change",
    owner: { sessionId: null, lastSeen: null }, task: "Task 31", plan: { path: "", title: "" },
    configHash: createHash("sha256").update(configText).digest("hex"), policy: { mode: "auto", source: "permission_mode" },
    stage: { name: "", status: "", runId: null, attempt: 0, startedAt: null }, stages: [], gates: {}, tests: {}, commits: [], retries: {}, spend: { agents: 0, tokens: 0 }, stop: null, needsHuman: null,
    ...ledger,
    ...(fullRun && ledger.tests?.full === undefined ? { tests: { ...ledger.tests, full: { stage: NET, attempt: 1, passed: true, red: false, runs: [], head: git(dir, "rev-parse", "HEAD") } } } : {}),
  }));
  return { dir, taskDir, ledgerPath, ledger: () => readLedger(ledgerPath) };
}

// The green full suite the safety net records, at HEAD as it is now: for a test that commits after the seed.
function greenAtHead(repo) {
  const ledger = readLedger(repo.ledgerPath);
  writeLedger(repo.ledgerPath, { ...ledger, tests: { ...ledger.tests, full: { stage: NET, attempt: 1, passed: true, red: false, runs: [], head: git(repo.dir, "rev-parse", "HEAD") } } });
}

const pb = (repo, ...args) => spawnSync("node", [CLI, ...args], { cwd: repo.dir, encoding: "utf8", env: env() });
const taskEnd = (repo) => pb(repo, "task", "end");

function ok(repo) {
  const result = taskEnd(repo);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function assertRefused(result, pattern, code = 1) {
  assert.equal(result.status, code, result.stdout);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, pattern);
}

function assertRunKept(repo) {
  assert.ok(existsSync(repo.ledgerPath), "the ledger stays");
  assert.ok(existsSync(join(repo.taskDir, "artifacts")), "the returns stay");
}

// An open unit, so what a task leaves for the human lands on its questions for G:publish.
const withUnit = (repo) => {
  const path = join(repo.dir, ".pairingbuddy", "run", "unit.json");
  writeFileSync(path, JSON.stringify({ unit: "T1a", branch: "feature", base: "main", baseSha: git(repo.dir, "rev-parse", "HEAD"), tasks: [], commits: [] }));
  return () => JSON.parse(readFileSync(path, "utf8"));
};

// Live: a follow-up unit whose only task found every finding fixed already ended with HEAD at its base, and pb still ran a
// publish run whose body listed the base's commit subjects as its changes. A unit with no commits of its own closes with
// nothing to publish: its publish run never opens, so no draft is written for it.
describe("a unit with no commits of its own", IN_PARALLEL, () => {
  const publishOpen = (repo) => pb(repo, "run", "open", "--kind", "publish");

  test("closes with nothing to publish where its publish run would open", () => {
    const repo = makeRepo();
    withUnit(repo);
    ok(repo);

    const opened = publishOpen(repo);

    assert.equal(opened.status, 0, opened.stderr);
    const printed = JSON.parse(opened.stdout);
    assert.equal(printed.closed, "skip");
    assert.match(printed.reason, /no commits past its base, so there is nothing to publish/);
    assert.equal(existsSync(join(repo.dir, ".pairingbuddy", "run", "unit.json")), false, "the unit is closed");
    assert.equal(existsSync(repo.taskDir), false, "no publish run was opened");
  });

  test("with a commit of its own, opens its publish run", () => {
    const repo = makeRepo();
    withUnit(repo);
    writeFileSync(join(repo.dir, "a.txt"), "widgets\n");
    git(repo.dir, "commit", "-q", "-am", "feat: widgets");
    writeLedger(repo.ledgerPath, { ...repo.ledger(), commits: [git(repo.dir, "rev-parse", "HEAD")] });
    greenAtHead(repo);
    ok(repo);

    const opened = publishOpen(repo);

    assert.equal(opened.status, 0, opened.stderr);
    assert.equal(JSON.parse(opened.stdout).closed, undefined);
    assert.ok(existsSync(repo.taskDir), "the publish run is open");
  });
});

describe("a finished task ends", IN_PARALLEL, () => {
  test("run/task goes, and everything around it stays", () => {
    const repo = makeRepo();

    const printed = ok(repo);

    assert.equal(printed.ok, true);
    assert.equal(existsSync(repo.taskDir), false, "run/task is removed");
    assert.ok(existsSync(join(repo.dir, ".pairingbuddy", "run", ".gitignore")), "run/ itself stays");
    assert.ok(existsSync(join(repo.dir, ".pairingbuddy", "test-config.json")), "project config stays");
    assert.ok(existsSync(join(repo.dir, ".pairingbuddy", "human-guidance.json")), "human guidance stays");
    assert.equal(git(repo.dir, "status", "--porcelain"), "");
  });
});

describe("tests the human cut", IN_PARALLEL, () => {
  test("the end names each cut test with the human's reason, as a check left to a person", () => {
    const cut = [{ id: "live", reason: "needs a live run", at: "2026-11-26T19:00:00Z", selector: { runner_id: "fake", test_file: "tests/live.mjs", test_function: "live" } }];
    const repo = makeRepo({ ledger: { ...FINISHED, tests: { cut } } });

    const printed = ok(repo);

    assert.deepEqual(printed.cut, [{ id: "live", reason: "needs a live run" }]);
  });
});

describe("tests existing tests stand for", IN_PARALLEL, () => {
  test("a test covered by existing tests is named with them, since nothing was written for it", () => {
    const perTest = { "already-checked": { covered: { done: true, after: null, guard: "existing", existing: [{ test_file: "tests/a.test.js", test_function: "keeps the total" }], reason: "no new behaviour" } } };
    const repo = makeRepo({ ledger: { ...FINISHED, tests: { perTest } } });

    const printed = ok(repo);

    assert.deepEqual(printed.guards, [{ id: "already-checked", reason: "nothing to write: existing tests already cover it (keeps the total in tests/a.test.js), and pb ran them" }]);
  });
});

// Whose dirty file: every dirty file but what pb's own test runs wrote is the human's, never touched and never a reason
// to refuse.
describe("a dirty tree is the human's: the task ends and nothing of theirs moves", IN_PARALLEL, () => {
  function dirtied() {
    const repo = makeRepo({ tracked: { "b.txt": "b\n", "c.txt": "c\n" } });
    writeFileSync(join(repo.dir, "a.txt"), "changed\n");
    writeFileSync(join(repo.dir, "b.txt"), "staged\n");
    git(repo.dir, "add", "b.txt");
    rmSync(join(repo.dir, "c.txt"));
    writeFileSync(join(repo.dir, "new.txt"), "new\n");
    return repo;
  }

  test("the task ends, and every dirty file stays exactly as it was", () => {
    const repo = dirtied();
    const before = git(repo.dir, "status", "--porcelain");

    ok(repo);

    assert.equal(git(repo.dir, "status", "--porcelain"), before, "nothing is stashed, staged or removed");
    assert.equal(readFileSync(join(repo.dir, "new.txt"), "utf8"), "new\n");
    assert.equal(git(repo.dir, "stash", "list"), "");
  });

  test("ignored files are not leftovers", () => {
    const repo = makeRepo();
    writeFileSync(join(repo.dir, ".pairingbuddy", "notes.json"), "{}\n");

    ok(repo);
  });

  test("the state directory is no leftover in a repo that neither ignores nor tracks it", () => {
    const repo = makeRepo({ ignored: "" });

    ok(repo);

    assert.equal(existsSync(repo.taskDir), false);
  });

  test("a changed tracked file in the state directory is no leftover either", () => {
    const repo = makeRepo({ ignored: "" });
    git(repo.dir, "add", "-f", ".pairingbuddy/human-guidance.json");
    git(repo.dir, "commit", "-q", "-m", "track guidance");
    greenAtHead(repo);
    writeFileSync(join(repo.dir, ".pairingbuddy", "human-guidance.json"), '{"more":1}\n');

    ok(repo);
  });

});

describe("what the ledger recorded must still stand", IN_PARALLEL, () => {
  const headOf = (repo) => git(repo.dir, "rev-parse", "HEAD");

  function committed(repo, text = "committed\n") {
    writeFileSync(join(repo.dir, "a.txt"), text);
    git(repo.dir, "commit", "-q", "-am", "a checkpoint");
    return headOf(repo);
  }

  const withLedger = (repo, fields) => writeLedger(repo.ledgerPath, { ...repo.ledger(), ...fields });

  test("a commit that left HEAD's history is refused by name, and the record stays", () => {
    const repo = makeRepo();
    const lost = committed(repo);
    withLedger(repo, { commits: [lost] });
    git(repo.dir, "reset", "-q", "--hard", "HEAD~1");

    assertRefused(taskEnd(repo), new RegExp(lost));
    assertRunKept(repo);
  });

  test("only the missing commits are named", () => {
    const repo = makeRepo();
    const kept = committed(repo, "kept\n");
    const lost = committed(repo, "lost\n");
    withLedger(repo, { commits: [kept, lost] });
    git(repo.dir, "reset", "-q", "--hard", "HEAD~1");

    const result = taskEnd(repo);

    assertRefused(result, new RegExp(lost));
    assert.ok(!result.stderr.includes(kept), "a commit still on HEAD is not named");
  });

  test("a commit git no longer knows counts as missing", () => {
    const repo = makeRepo();
    const gone = "0123456789abcdef0123456789abcdef01234567";
    withLedger(repo, { commits: [gone] });

    assertRefused(taskEnd(repo), new RegExp(gone));
  });

  test("commits still on HEAD pass, with later commits on top", () => {
    const repo = makeRepo();
    const kept = committed(repo);
    withLedger(repo, { commits: [kept] });
    committed(repo, "later\n");
    greenAtHead(repo);

    ok(repo);
  });

  // A test may be disabled only for a while inside the task: never for good, so no ask or step can skip a failing test.
  test("a skip marker the task added and left in its commits is refused by where it is, and the run stays", () => {
    const repo = makeRepo();
    mkdirSync(join(repo.dir, "tests"), { recursive: true });
    writeFileSync(join(repo.dir, "tests", "x.test.mjs"), "import { test } from 'node:test';\ntest.skip('opens', () => {});\n");
    git(repo.dir, "add", "tests/x.test.mjs");
    git(repo.dir, "commit", "-q", "-m", "skip it for now");
    withLedger(repo, { commits: [headOf(repo)] });
    greenAtHead(repo);

    assertRefused(taskEnd(repo), /never ends a task with a test disabled: tests\/x\.test\.mjs:2 test\.skip\('opens'/);
    assertRunKept(repo);
  });

  // H3 (live, 2026-12-25): a placeholder under a skip guard leaves the suite green, so only the test's own lines tell. No
  // task ends with one among its tests, whatever any review said.
  test("a placeholder among the task's tests refuses the end, naming it, though a skip guard kept the suite green", () => {
    const repo = makeRepo({ ledger: { ...FINISHED, stages: [...DONE_STAGES, { name: "code-tdd", status: "done", attempt: 1 }] } });
    mkdirSync(join(repo.dir, "tests"), { recursive: true });
    writeFileSync(join(repo.dir, "tests", "a.test.mjs"), 'describe.skipIf(!process.env.NEEDS_SERVICE)("store", () => {\n  it("t1", () => {\n    throw new Error("not implemented");\n  });\n});\n');
    git(repo.dir, "add", "tests/a.test.mjs");
    git(repo.dir, "commit", "-q", "-m", "test: placeholders");
    withLedger(repo, { commits: [headOf(repo)] });
    greenAtHead(repo);
    const key = "code-tdd.create-test-placeholders.-.r1.a1";
    writeFileSync(join(repo.taskDir, "artifacts", `${key}.json`), JSON.stringify({ pb_key: key, ambiguity: "", files_changed: [], tests: [{ test_id: "t1", test_case_id: "c", scenario_id: "s", runner_id: "fake", test_file: "tests/a.test.mjs", test_function: "t1" }] }));

    assertRefused(taskEnd(repo), /pb never takes a test that is gone or still a placeholder as done: t1 \(t1 in tests\/a\.test\.mjs\): its body is still the placeholder/);
    assertRunKept(repo);
  });

  // A "done" pb recorded is a claim the tree at HEAD must back. Live: the build listed a case as done, then deleted its file
  // as a duplicate, and every later run ended red on it.
  const listedTest = (repo, file, name) => {
    const key = "code-tdd.create-test-placeholders.-.r1.a1";
    writeFileSync(join(repo.taskDir, "artifacts", `${key}.json`), JSON.stringify({ pb_key: key, ambiguity: "", files_changed: [], tests: [{ test_id: "t1", test_case_id: "c", scenario_id: "s", runner_id: "fake", test_file: file, test_function: name }] }));
  };
  const withBuild = { ledger: { ...FINISHED, stages: [...DONE_STAGES, { name: "code-tdd", status: "done", attempt: 1 }] } };

  test("a listed test whose file a later commit deleted refuses the end, naming it", () => {
    const repo = makeRepo(withBuild);
    mkdirSync(join(repo.dir, "tests"), { recursive: true });
    writeFileSync(join(repo.dir, "tests", "orders.test.mjs"), 'it("totals orders", () => {\n  expect(total([2, 3])).toBe(5);\n});\n');
    git(repo.dir, "add", "tests/orders.test.mjs");
    git(repo.dir, "commit", "-q", "-m", "test: totals");
    git(repo.dir, "rm", "-q", "tests/orders.test.mjs");
    git(repo.dir, "commit", "-q", "-m", "test: drop a duplicate");
    withLedger(repo, { commits: [headOf(repo)] });
    greenAtHead(repo);
    listedTest(repo, "tests/orders.test.mjs", "totals orders");

    assertRefused(taskEnd(repo), /t1 \(totals orders in tests\/orders\.test\.mjs\): it is not in the tree at HEAD/);
    assertRunKept(repo);
  });

  test("a listed test its file no longer declares refuses the end too", () => {
    const repo = makeRepo(withBuild);
    mkdirSync(join(repo.dir, "tests"), { recursive: true });
    writeFileSync(join(repo.dir, "tests", "orders.test.mjs"), 'it("counts widgets", () => {\n  expect(count([1])).toBe(1);\n});\n');
    git(repo.dir, "add", "tests/orders.test.mjs");
    git(repo.dir, "commit", "-q", "-m", "test: widgets");
    withLedger(repo, { commits: [headOf(repo)] });
    greenAtHead(repo);
    listedTest(repo, "tests/orders.test.mjs", "totals orders");

    assertRefused(taskEnd(repo), /t1 \(totals orders in tests\/orders\.test\.mjs\): it is not in the tree at HEAD/);
  });

  // Live: a mend task merged its base, which brought in a marker; what the task added is its own change against the base.
  test("a marker a base merge brought in is not the task's, and the task ends", () => {
    const repo = makeRepo();
    writeFileSync(join(repo.dir, ".pairingbuddy", "git-config.json"), JSON.stringify({ config_globs: ["**"], pr: { base_branch: "main" } }));
    git(repo.dir, "checkout", "-q", "-b", "main");
    mkdirSync(join(repo.dir, "tests"), { recursive: true });
    writeFileSync(join(repo.dir, "tests", "x.test.mjs"), "it.todo('later');\n");
    git(repo.dir, "add", "tests/x.test.mjs");
    git(repo.dir, "commit", "-q", "-m", "base work");
    git(repo.dir, "checkout", "-q", "feature");
    const own = committed(repo);
    git(repo.dir, "merge", "-q", "--no-edit", "main");
    withLedger(repo, { commits: [own, headOf(repo)] });
    greenAtHead(repo);

    ok(repo);
  });

  const greenRun = (head, over = {}) => ({ stage: NET, attempt: 1, passed: true, red: false, runs: [], head, ...over });

  // The stage already went again once for a moved HEAD, so a second move is the human's.
  const SENT_BACK_ONCE = [{ from: "task end", to: NET, seq: 0 }];

  // pb runs its own suite: a stage sent back before is sent back again, every time, and the human is never asked to type it.
  test("a commit after the green run of a stage already sent back sends it back again, naming both, and asks the human nothing", () => {
    const repo = makeRepo();
    const tested = headOf(repo);
    withLedger(repo, { tests: { full: greenRun(tested) }, sentBack: SENT_BACK_ONCE });
    const moved = committed(repo);

    const result = taskEnd(repo);

    assertRefused(result, new RegExp(`${tested}.*${moved}`));
    assert.match(result.stderr, /sent back/);
    assert.doesNotMatch(result.stderr, /human/);
    assert.equal(readLedger(repo.ledgerPath).sentBack.length, SENT_BACK_ONCE.length + 1);
    assertRunKept(repo);
  });

  // Live: the review and the task end's suite check sent one task back round after round, with nothing the build could
  // change. Every send-back is a try of the one stall rule, whatever sent it: STALL_AFTER rounds with no progress end the
  // task with the suite a doubt G:publish lists, never one more round.
  test("send-backs from the review and the task end that made no progress stall: the task ends with a doubt, nothing sent back", () => {
    const repo = makeRepo();
    const rounds = Array.from({ length: STALL_AFTER - 1 }, (_, seq) => (seq % 2 === 0 ? { from: NET, to: "code-tdd", seq } : { from: "task end", to: NET, seq }));
    withLedger(repo, { tests: { full: greenRun(headOf(repo)) }, sentBack: rounds });
    committed(repo);
    const unit = withUnit(repo);

    assert.equal(ok(repo).ok, true);
    assert.ok(unit().questions.some(({ gate, ambiguity }) => gate === "G:publish" && /full suite ran at/.test(ambiguity)));
  });

  // The suite ran on changes not yet committed, and the commit after it holds exactly those: the run proved HEAD's tree.
  test("a commit of exactly the tree the green run tested keeps that run", () => {
    const repo = makeRepo({ ledger: FINISHED });
    writeFileSync(join(repo.dir, "a.txt"), "tested before the commit\n");
    assert.equal(pb(repo, "test", "--full").status, 0);
    git(repo.dir, "commit", "-q", "-am", "the change the suite ran on");

    ok(repo);
  });

  // A change the suite never saw: the stage that runs it goes again, once, so the workflow proves HEAD with no human.
  test("a change after the green run sends the run back to the safety-net stage once", () => {
    const repo = makeRepo();
    withLedger(repo, { tests: { full: greenRun(headOf(repo)) } });
    committed(repo);

    const result = taskEnd(repo);

    assertRefused(result, /sent back to the safety-net review/);
    assert.doesNotMatch(result.stderr, /ask the human/);
    const ledger = repo.ledger();
    assert.equal(ledger.stages.find(({ name }) => name === NET).status, "redo");
    assert.equal(ledger.gates[GATE], undefined, "G:task-end comes due again");
    assert.deepEqual(ledger.sentBack.map(({ from, to }) => ({ from, to })), [{ from: "task end", to: NET }]);
    assertRunKept(repo);
  });

  test("after the send-back, the next action starts the safety-net stage again", () => {
    const repo = makeRepo();
    withLedger(repo, { tests: { full: greenRun(headOf(repo)) } });
    committed(repo);
    assertRefused(taskEnd(repo), /sent back/);

    const status = pb(repo, "status", "--action");

    assert.equal(status.status, 0, status.stderr);
    const { action } = JSON.parse(status.stdout);
    assert.match(action, /Start the workflow pairingbuddy:code-safety-net by name/);
    assert.equal(startArgs(repo.dir ?? repo, "code-safety-net").attempt, 2);
  });

  test("a task end refusal that sends the run back keeps nothing: status names the stage, and the views do not wait", () => {
    const repo = makeRepo();
    withLedger(repo, { tests: { full: greenRun(headOf(repo)) } });
    committed(repo);
  
    assertRefused(taskEnd(repo), /sent back/);
  
    assert.equal(existsSync(join(repo.dir, ".pairingbuddy", "run", "human-wait.json")), false, "no refusal is kept");
    assert.equal(readRun(ROOT, repo.dir).humanHolds, false);
  });

  // H3: no full suite on record is no proof, never a pass. The stage that runs it goes again once, with no human.
  test("no full suite on record sends the run back to the safety-net stage once", () => {
    const repo = makeRepo({ fullRun: false });

    const result = taskEnd(repo);

    assertRefused(result, /no full suite.*sent back to the safety-net review/);
    assert.equal(repo.ledger().stages.find(({ name }) => name === NET).status, "redo");
    assert.deepEqual(repo.ledger().sentBack.map(({ from, to }) => ({ from, to })), [{ from: "task end", to: NET }]);
    assertRunKept(repo);
  });

  test("no full suite on record after one send-back sends the stage back again, and asks the human nothing", () => {
    const repo = makeRepo({ fullRun: false });
    withLedger(repo, { sentBack: SENT_BACK_ONCE });

    const result = taskEnd(repo);

    assertRefused(result, /no full suite.*sent back/);
    assert.doesNotMatch(result.stderr, /human/);
  });

  test("the step tier's record never stands in for the full suite", () => {
    const repo = makeRepo({ fullRun: false });
    withLedger(repo, { tests: { checkpoint: greenRun(headOf(repo)) }, sentBack: SENT_BACK_ONCE });

    assertRefused(taskEnd(repo), /no full suite/);
  });

  test("a failed run on the current HEAD is refused", () => {
    const repo = makeRepo();
    withLedger(repo, { tests: { full: greenRun(headOf(repo), { passed: false }) } });

    assertRefused(taskEnd(repo), /full suite/);
    assertRunKept(repo);
  });

  test("the green run's own HEAD passes", () => {
    const repo = makeRepo();
    withLedger(repo, { tests: { full: greenRun(headOf(repo)) } });

    ok(repo);
  });

  test("the commit check comes before the dirty tree, so a reset is named first", () => {
    const repo = makeRepo();
    const lost = committed(repo);
    withLedger(repo, { commits: [lost] });
    git(repo.dir, "reset", "-q", "--hard", "HEAD~1");
    writeFileSync(join(repo.dir, "leftover.txt"), "x\n");

    const result = taskEnd(repo);

    assertRefused(result, new RegExp(lost));
    assert.ok(!result.stderr.includes("leftover.txt"));
  });
});

describe("gates and stages come first", IN_PARALLEL, () => {
  const stageAt = (name, status) => ({ name, status, runId: "wf_2", attempt: 1, startedAt: null });

  for (const [name, ledger, pattern] of [
    ["no stage has run", { stage: stageAt("", ""), stages: [], gates: {} }, /code-config.*not done|not finished/],
    ["config is done and safety-net never ran", { stage: stageAt(CONFIG, "done"), stages: [DONE_STAGES[0]], gates: {} }, /code-safety-net/],
    ["safety-net is active", { stage: stageAt(NET, "active"), stages: [DONE_STAGES[0]], gates: {} }, /code-safety-net/],
    ["safety-net failed", { stage: stageAt(NET, "failed"), stages: [DONE_STAGES[0], { ...DONE_STAGES[1], status: "failed" }], gates: {} }, /code-safety-net/],
    ["a human sent safety-net back", { stage: stageAt(NET, "redo"), stages: [DONE_STAGES[0], { ...DONE_STAGES[1], status: "redo" }], gates: {} }, /code-safety-net/],
  ]) {
    test(`refused when ${name}`, () => {
      const repo = makeRepo({ ledger });

      assertRefused(taskEnd(repo), pattern);
      assertRunKept(repo);
    });
  }

  for (const [name, ledger, pattern] of [
    ["the gate has not been evaluated", { ...FINISHED, gates: {} }, /G:task-end/],
    ["the gate waits for a human", { ...FINISHED, gates: {}, needsHuman: { gate: GATE, reason: "the gate policy is default, not auto", seq: 1 } }, /G:task-end/],
    ["a human answered stop", { ...FINISHED, gates: { [GATE]: { source: "human", answer: "stop" } }, stop: { reason: "the human answered stop at G:task-end", seq: 1, code: HUMAN_STOPPED } }, /stop/],
    ["the run has stopped", { ...FINISHED, stop: { reason: "the commit could not be signed", seq: 1, code: COMMIT_FAILED } }, /could not be signed/],
  ]) {
    test(`refused when ${name}`, () => {
      const repo = makeRepo({ ledger });

      assertRefused(taskEnd(repo), pattern);
      assertRunKept(repo);
    });
  }

  test("a human approval counts as passing the gate", () => {
    const repo = makeRepo({ ledger: { ...FINISHED, gates: { [GATE]: { source: "human-cli", answer: "approve" } } } });

    ok(repo);
  });

  test("an unpassed gate is reported before a dirty tree", () => {
    const repo = makeRepo({ ledger: { ...FINISHED, gates: {} } });
    writeFileSync(join(repo.dir, "leftover.txt"), "x\n");

    const result = taskEnd(repo);

    assertRefused(result, /G:task-end/);
    assert.ok(!result.stderr.includes("leftover.txt"), "the gate speaks first");
  });

  test("an unfinished stage is reported before the gate", () => {
    const repo = makeRepo({ ledger: { stage: stageAt(NET, "active"), stages: [DONE_STAGES[0]], gates: {} } });

    const result = taskEnd(repo);

    assertRefused(result, /code-safety-net/);
    assert.ok(!result.stderr.includes("G:task-end"), "the stage speaks first");
  });

  test("a hand-edited ledger is refused", () => {
    const repo = makeRepo();
    writeFileSync(repo.ledgerPath, readFileSync(repo.ledgerPath, "utf8").replace('"task": "Task 31"', '"task": "Edited"'));

    assertRefused(taskEnd(repo), /"Accept" in \/pb-questions/);
    assertRunKept(repo);
  });

  test("no run here", () => {
    const dir = makeDir("pb-no-run-");
    git(dir, "init", "-q", "-b", "feature");

    assertRefused(pb({ dir }, "task", "end"), /no run here/);
  });

  test("arguments are refused", () => {
    const repo = makeRepo();

    assertRefused(pb(repo, "task", "end", "--force"), /usage: pb task end/, 2);
    assertRunKept(repo);
  });
});

const PLAN_PATH = "plan.md";
const TITLE = "Task 2: The second task";
const PLAN_TEXT = ["# Plan", "", "- [x] **Task 1: The first task**", "", "  **Goal:** done.", "", `- [ ] **${TITLE}**`, "", "- [ ] **Task 3: The third task**", ""].join("\n");
const planLedger = (title = TITLE, path = PLAN_PATH) => ({ ...FINISHED, plan: { path, title } });
const planOf = (repo) => readFileSync(join(repo.dir, PLAN_PATH), "utf8");
// The plan is the human's working document, which git does not track (as docs/plans/ in pb's own repo).
const untouchedPlanRepo = (ledger = planLedger(), text = PLAN_TEXT) => makeRepo({ ledger, untracked: { [PLAN_PATH]: text } });
const status = (repo) => git(repo.dir, "status", "--porcelain", "--untracked-files=all");

describe("the plan checkbox", IN_PARALLEL, () => {
  test("the box with this title is ticked, and nothing else in the plan changes", () => {
    const repo = untouchedPlanRepo();

    const printed = ok(repo);

    assert.equal(planOf(repo), PLAN_TEXT.replace(`- [ ] **${TITLE}**`, `- [x] **${TITLE}**`));
    assert.deepEqual(printed.plan, { path: PLAN_PATH, title: TITLE, ticked: true });
    assert.equal(existsSync(repo.taskDir), false);
  });

  // The family: plans have one home, the main checkout's .pairingbuddy/plans/, and a run in a linked worktree finds it.
  // Task end ticks the box there and reads it again for a spike's close, and plan next reads the same plan.
  test("a run in a linked worktree finds its plan in the main checkout", () => {
    const ref = ".pairingbuddy/plans/widgets/plan.md";
    const spikeStages = ["code-spike-unit", "code-spike-document"].map((name) => ({ name, status: "done", attempt: 1 }));
    const spike = { taskType: "spike", stage: { ...FINISHED.stage, name: "code-spike-document" }, stages: spikeStages, gates: { "G:unit": { source: "auto" }, [GATE]: { source: "auto" } } };
    const repo = makeRepo({ ledger: { ...planLedger(TITLE, ref), ...spike } });
    mkdirSync(join(repo.dir, ".pairingbuddy", "plans", "widgets"), { recursive: true });
    writeFileSync(join(repo.dir, ref), PLAN_TEXT.replace("# Plan\n", "# Plan\n\n## Tasks\n\n### Tracer 1: Widgets\n\n#### PR: Widgets\n"));
    const w1 = join(makeDir("pb-wt-"), "w1");
    git(repo.dir, "worktree", "add", "-q", "--detach", w1, "HEAD");
    for (const name of ["run", "test-config.json", "human-guidance.json", "git-config.json"]) cpSync(join(repo.dir, ".pairingbuddy", name), join(w1, ".pairingbuddy", name), { recursive: true });
    rmSync(join(repo.dir, ".pairingbuddy", "run"), { recursive: true });
    const inW1 = { dir: w1 };

    const ended = pb(inW1, "task", "end");
    const next = pb(inW1, "plan", "next", ref, "--dry-run");

    assert.equal(ended.status, 0, ended.stderr);
    assert.match(readFileSync(join(repo.dir, ref), "utf8"), /- \[x\] \*\*Task 2/, "task end ticked the main checkout's plan");
    assert.equal(next.status, 0, next.stderr);
    assert.deepEqual(JSON.parse(next.stdout).units[0].tasks.map(({ checked }) => checked), [true, true, false], "plan next reads the same plan, with the box task end ticked");
  });

  test("a title with no bold still matches", () => {
    const repo = untouchedPlanRepo(planLedger("Plain"), "- [ ] Plain\n- [ ] Other\n");

    ok(repo);

    assert.equal(planOf(repo), "- [x] Plain\n- [ ] Other\n");
  });

  test("a title holding regex characters is taken literally", () => {
    const title = "Task (1): a.b*";
    const repo = untouchedPlanRepo(planLedger(title), `- [ ] **Task (1): aXbbb**\n- [ ] **${title}**\n`);

    ok(repo);

    assert.equal(planOf(repo), `- [ ] **Task (1): aXbbb**\n- [x] **${title}**\n`);
  });

  test("a box already ticked is left alone, so a repeat after a crash still ends the task", () => {
    const text = PLAN_TEXT.replace(`- [ ] **${TITLE}**`, `- [x] **${TITLE}**`);
    const repo = untouchedPlanRepo(planLedger(), text);

    const printed = ok(repo);

    assert.equal(planOf(repo), text);
    assert.equal(printed.plan.ticked, false);
    assert.equal(existsSync(repo.taskDir), false);
  });

  test("no plan writes nothing about one", () => {
    const repo = makeRepo({ untracked: { [PLAN_PATH]: PLAN_TEXT } });

    const printed = ok(repo);

    assert.equal(planOf(repo), PLAN_TEXT);
    assert.equal(printed.plan, null);
  });

  for (const [name, repoOf, pattern] of [
    ["no box has the title", () => untouchedPlanRepo(planLedger("Task 9: Gone")), /Task 9: Gone/],
    ["two boxes have the title", () => untouchedPlanRepo(planLedger(), `${PLAN_TEXT}- [ ] **${TITLE}**\n`), /2 boxes/],
    ["the plan file is gone", () => makeRepo({ ledger: planLedger() }), /plan\.md/],
    ["the plan is outside the repo", () => makeRepo({ ledger: planLedger(TITLE, "../plan.md") }), /outside the repo/],
  ]) {
    test(`refused when ${name}, with the run kept`, () => {
      const repo = repoOf();

      assertRefused(taskEnd(repo), pattern);
      assertRunKept(repo);
    });
  }

  test("a plan linked to a file outside the repo is refused, and that file is left alone", () => {
    const outside = join(makeDir("pb-plan-outside-"), "plan.md");
    writeFileSync(outside, PLAN_TEXT);
    const repo = makeRepo({ ledger: planLedger() });
    symlinkSync(outside, join(repo.dir, PLAN_PATH));
    git(repo.dir, "add", PLAN_PATH);
    git(repo.dir, "commit", "-q", "-m", "link the plan");

    assertRefused(taskEnd(repo), /symlink/);

    assertRunKept(repo);
    assert.equal(readFileSync(outside, "utf8"), PLAN_TEXT);
  });

  test("an unpassed gate leaves the box unticked", () => {
    const repo = untouchedPlanRepo({ ...planLedger(), gates: {} });

    assertRefused(taskEnd(repo), /G:task-end/);
    assert.equal(planOf(repo), PLAN_TEXT);
  });

  test("a ledger.plan title naming a human task is refused by name, and nothing is touched", () => {
    const humanTitle = "Task 4: [HUMAN] Sign it";
    const humanPlan = `${PLAN_TEXT}- [ ] **${humanTitle}**\n`;
    const repo = untouchedPlanRepo(planLedger(humanTitle), humanPlan);
    const unitPath = unitFile(repo);
    const unitText = JSON.stringify({ base: "feature", baseSha: git(repo.dir, "rev-parse", "HEAD"), tasks: [], commits: [] });
    writeFileSync(unitPath, unitText);

    const result = taskEnd(repo);

    assertRefused(result, /Task 4: \[HUMAN\] Sign it/);
    assert.match(result.stderr, /human task/);
    assert.match(result.stderr, /only a person does it, then picks "I did task 4" in \/pb-questions/);
    assert.equal(planOf(repo), humanPlan);
    assertRunKept(repo);
    assert.equal(readFileSync(unitPath, "utf8"), unitText);
  });
});

describe("pb task end is the only checkbox writer", IN_PARALLEL, () => {
  const GATE_HOOK = join(ROOT, "hooks", "gate-boot.mjs");
  const SOURCE_DIRS = ["cli", "hooks", "shared-node"];
  const WRITER = "shared-node/plan-boxes.mjs";

  function gateCall(repo, payload) {
    const input = JSON.stringify({ session_id: "s1", cwd: repo.dir, permission_mode: "auto", ...payload });
    return JSON.parse(spawnSync("node", [GATE_HOOK], { input, encoding: "utf8", env: env() }).stdout || "{}").hookSpecificOutput;
  }

  const tickingWrite = (repo) => ({ tool_name: "Write", tool_input: { file_path: join(repo.dir, PLAN_PATH), content: PLAN_TEXT.replace(`- [ ] **${TITLE}**`, `- [x] **${TITLE}**`) } });

  test("the gate denies a tool that ticks the box, and pb task end ticks it", () => {
    const repo = untouchedPlanRepo();

    assert.equal(gateCall(repo, tickingWrite(repo)).permissionDecision, "deny");
    assert.equal(planOf(repo), PLAN_TEXT);

    ok(repo);

    assert.match(planOf(repo), /- \[x\] \*\*Task 2/);
  });

  test("the gate denies a subagent too", () => {
    const repo = untouchedPlanRepo();

    assert.equal(gateCall(repo, { ...tickingWrite(repo), agent_id: "a1", agent_type: "pairingbuddy:apply-config-change" }).permissionDecision, "deny");
  });

  test("the runner cannot end a task", () => {
    const repo = untouchedPlanRepo();
    const payload = { tool_name: "Bash", tool_input: { command: `node ${CLI} task end` }, agent_id: "a1", agent_type: "pairingbuddy:runner" };

    const decision = gateCall(repo, payload);

    assert.equal(decision.permissionDecision, "deny");
    assert.match(decision.permissionDecisionReason, /main context/);
  });

  test("only the plan-box module ticks, and only pb task end calls it", () => {
    const sources = SOURCE_DIRS.flatMap((dir) => readdirSync(join(ROOT, dir)).filter((name) => name.endsWith(".mjs")).map((name) => `${dir}/${name}`));
    const callers = sources.filter((path) => path !== WRITER && readFileSync(join(ROOT, path), "utf8").includes("tickPlanBox("));

    assert.deepEqual(callers, ["cli/pb.mjs"]);
    const cli = readFileSync(CLI, "utf8");
    assert.equal(cli.split("tickPlanBox(").length - 1, 1, "one call site");
    assert.match(cli, /function tickedPlan[^]*tickPlanBox\([^]*function taskEnd/, "it sits in the task end path");
  });
});

describe("the real verbs carry a no-change docs step to the end", () => {
  const key = (stage, role) => `${stage}.${role}.-.r1.a1`;
  const CONFIG_KEY = key(CONFIG, "apply-config-change");
  const DOCS_KEY = key(NET, "update-documentation");

  const writeReturn = (repo, pbKey, fields) => writeFileSync(join(repo.taskDir, "artifacts", `${pbKey}.json`), JSON.stringify({ pb_key: pbKey, ...fields }));

  function run(repo, ...args) {
    const result = pb(repo, ...args);
    assert.equal(result.status, 0, `${args.join(" ")}: ${result.stderr}`);
    return JSON.parse(result.stdout);
  }

  test("one commit, a passed gate and a clean end", () => {
    const repo = makeRepo({ ledger: { stage: { name: CONFIG, status: "active", runId: "wf_1", attempt: 1, startedAt: null } } });
    const before = git(repo.dir, "rev-list", "--count", "HEAD");
    writeFileSync(join(repo.dir, "a.txt"), "changed\n");
    writeReturn(repo, CONFIG_KEY, { ambiguity: "", commit_subject: "set a", files_changed: ["a.txt"] });

    assert.equal(run(repo, "checkpoint", "--step", "config", "--from", CONFIG_KEY).committed, true);
    run(repo, "stage", "finish");

    const ledger = repo.ledger();
    writeLedger(repo.ledgerPath, { ...ledger, stage: { name: NET, status: "active", runId: "wf_2", attempt: 1, startedAt: null } });
    writeReturn(repo, DOCS_KEY, { commit_subject: "", files_changed: [] });

    assert.equal(run(repo, "checkpoint", "--step", "docs", "--from", DOCS_KEY).committed, false);
    run(repo, "test", "--full");
    recordCleanLensReturns(repo, NET, "config_change", 1);
    run(repo, "stage", "finish");
    assert.equal(run(repo, "gate", "eval").result, "auto-pass");
    run(repo, "task", "end");

    assert.equal(existsSync(repo.taskDir), false);
    assert.equal(Number(git(repo.dir, "rev-list", "--count", "HEAD")) - Number(before), 1);
    assert.equal(git(repo.dir, "log", "-1", "--format=%s"), "chore: set a");
  });

});

describe("the task record carries the task ledger", IN_PARALLEL, () => {
  // A repo whose task is finished and whose unit is open, with the full-suite result pb test --full records.
  // With { plan: { title } } it also commits a plan holding that box and points ledger.plan at it.
  function finishedTaskInUnit(extraLedger = {}, { plan = null } = {}) {
    const repo = makeRepoWithRemote({ openTask: false, remote: true });
    const opened = pb(repo, "unit", "open", "--type", "chore", "--slug", "x");
    assert.equal(opened.status, 0, `unit open: ${opened.stderr}`);
    const run = pb(repo, "run", "open", "--kind", "code");
    assert.equal(run.status, 0, `run open: ${run.stderr}`);
    if (plan) {
      ignorePlan(repo.dir, PLAN_PATH);
      writeFileSync(join(repo.dir, PLAN_PATH), `- [ ] **${plan.title}**\n`);
    }
    const head = git(repo.dir, "rev-parse", "HEAD");
    const configText = readFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"), "utf8");
    writeLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), withIntake({
      ...repo.ledger(),
      task: "Task A",
      configHash: createHash("sha256").update(configText).digest("hex"),
      ...FINISHED,
      tests: { full: { stage: NET, attempt: 1, passed: true, red: false, runs: [], head } },
      ...(plan ? { plan: { path: PLAN_PATH, title: plan.title } } : {}),
      ...extraLedger,
    }));
    return { repo, head };
  }

  test("task-end-records-full-suite-result", () => {
    const { repo, head } = finishedTaskInUnit();

    ok(repo);

    const [record] = readUnitRecord(repo).tasks;
    assert.deepEqual(record.fullSuite, { passed: true, head }, "the task record carries the full-suite result of the task ledger");
  });

  test("task_end_record_carries_lenses", () => {
    const lenses = { "safety-net": { stage: NET, attempt: 1, lenses: [{ name: "config-fit", model: "sonnet" }], survivors: 0, refuted: 0, unrefuted: 0, uncovered: [] } };
    const { repo } = finishedTaskInUnit({ lenses });

    ok(repo);

    const [record] = readUnitRecord(repo).tasks;
    assert.deepEqual(record.lenses, lenses, "the task record carries the lens record of the task ledger");
  });

  test("task-end-record-title-is-ledger-plan-title", () => {
    const planTitle = "Task 1: Parse units";
    const { repo } = finishedTaskInUnit({ task: `${planTitle}\n\nRead the headings.` }, { plan: { title: planTitle } });

    ok(repo);

    const [record] = readUnitRecord(repo).tasks;
    assert.equal(record.title, planTitle, "the task record's title is the plan title, not the task text");
  });

  test("task-end-carries-the-human-commits-into-the-unit", () => {
    const { repo, head } = finishedTaskInUnit({ commits: [], humanCommits: [] });
    writeLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), { ...repo.ledger(), commits: [head], humanCommits: [head] });

    ok(repo);

    const unit = readUnitRecord(repo);
    assert.deepEqual(unit.commits, [head], "the run's commits join the unit as before");
    assert.deepEqual(unit.humanCommits, [head], "the commits the run adopted from a human stay marked as the human's in the unit");
  });

  test("task-end-with-the-suite-green-marks-the-task's-open-questions-probably-settled", () => {
    const { repo } = finishedTaskInUnit({ task: "Task A" });
    const asked = (task, ambiguity) => ({ gate: "G:task-end", task, step: "a reviewer", ambiguity });
    writeFileSync(unitFile(repo), JSON.stringify({ ...readUnitRecord(repo), questions: [asked("Task A", "Doubt one?"), asked("Task B", "Doubt two?")] }));

    ok(repo);

    assert.deepEqual(readUnitRecord(repo).questions.map((q) => q.likelySettled === true), [true, false]);
  });

  // Scenario: fix-twice. The task record keeps a bug fix's family, so the pull request can name it.
  test("task-end-record-carries-a-bug-fix's-family", () => {
    const { repo } = finishedTaskInUnit();
    const artifacts = join(repo.dir, ".pairingbuddy", "run", "task", "artifacts");
    mkdirSync(artifacts, { recursive: true });
    const key = "code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1";
    const family = [{ site: "the rename verb", why: "it trims the name the same way", test_case_ids: ["c2"] }];
    writeFileSync(join(artifacts, `${key}.json`), JSON.stringify({ pb_key: key, ambiguity: "", notes: "", scenarios: [], family }));

    ok(repo);

    const [record] = readUnitRecord(repo).tasks;
    assert.deepEqual(record.family, { members: [{ site: "the rename verb", why: "it trims the name the same way" }] });
  });

  // The task record keeps the final checks its scenarios named, so the publish run runs them (or lists them for a person).
  test("task-end-record-carries-the-task's-final-checks", () => {
    const { repo } = finishedTaskInUnit();
    const artifacts = join(repo.dir, ".pairingbuddy", "run", "task", "artifacts");
    mkdirSync(artifacts, { recursive: true });
    const key = "code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1";
    const final_checks = [{ check_id: "boots", description: "the app boots", command: "make up" }];
    writeFileSync(join(artifacts, `${key}.json`), JSON.stringify({ pb_key: key, ambiguity: "", notes: "", scenarios: [], final_checks }));

    ok(repo);

    const [record] = readUnitRecord(repo).tasks;
    assert.deepEqual(record.finalChecks, [{ id: "boots", description: "the app boots", command: "make up" }]);
  });

  test("task-end-record-title-is-task-text-without-plan", () => {
    const { repo } = finishedTaskInUnit({ task: "Task A" });

    ok(repo);

    const [record] = readUnitRecord(repo).tasks;
    assert.equal(record.title, "Task A", "with no plan the task record's title stays the task text");
  });
});

test("next-action-after-refactoring-task-end-is-publish-run", () => {
  const repo = makeRepoWithRemote({ openTask: false, remote: true });
  assert.equal(pb(repo, "unit", "open", "--type", "refactor", "--slug", "x").status, 0, "unit open");
  assert.equal(pb(repo, "run", "open", "--kind", "code").status, 0, "run open");
  const head = git(repo.dir, "rev-parse", "HEAD");
  const configText = readFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"), "utf8");
  writeLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), withIntake({
    ...repo.ledger(),
    taskType: "refactoring",
    task: "Task A",
    configHash: createHash("sha256").update(configText).digest("hex"),
    ...FINISHED,
    stages: ["code-refactor-scope", "code-refactor-apply", NET].map((name) => ({ name, status: "done", attempt: 1 })),
    gates: { "G:scope": { source: "auto" }, [GATE]: { source: "auto" } },
    tests: { full: { stage: NET, attempt: 1, passed: true, red: false, runs: [], head } },
  }));
  ok(repo);

  const { action } = JSON.parse(pb(repo, "status", "--action").stdout);

  assert.match(action, /run open --kind publish/, "after a refactoring task ends, the next action opens the publish run");
});

// The stop family at task end: whatever the session did after the green run, in any order of two, task end either ends
// the task or says what the session itself does next (commit, or start the stage pb sent the run back to). A command
// only the human types comes only after one send-back already happened (2026-12-02).
describe("after the green run, two of the session's moves never hand the human a command", IN_PARALLEL, () => {
  const headNow = (repo) => git(repo.dir, "rev-parse", "HEAD");
  const MOVES = {
    commitTested: (repo, n) => {
      writeFileSync(join(repo.dir, "a.txt"), `tested ${n}\n`);
      assert.equal(pb(repo, "test", "--full").status, 0);
      git(repo.dir, "commit", "-q", "-am", `the change the suite ran on ${n}`);
    },
    commitUntested: (repo, n) => {
      writeFileSync(join(repo.dir, "a.txt"), `untested ${n}\n`);
      git(repo.dir, "commit", "-q", "-am", `a change after the run ${n}`);
    },
    leaveTested: (repo, n) => {
      writeFileSync(join(repo.dir, "a.txt"), `tested, left ${n}\n`);
      assert.equal(pb(repo, "test", "--full").status, 0);
    },
    leaveUntested: (repo, n) => writeFileSync(join(repo.dir, "a.txt"), `untested, left ${n}\n`),
  };
  const HUMAN_WORDS = /ask the human|the human (?:types|runs)|tell the human/i;

  for (const first of Object.keys(MOVES)) {
    for (const second of Object.keys(MOVES)) {
      test(`${first} then ${second}`, () => {
        const repo = makeRepo({ ledger: FINISHED });
        assert.equal(pb(repo, "test", "--full").status, 0, "the green run");
        assert.ok(headNow(repo));
        MOVES[first](repo, 1);
        MOVES[second](repo, 2);

        const result = taskEnd(repo);

        if (result.status === 0) return;
        const sentBefore = (repo.ledger().sentBack ?? []).length > 0 && !/sent back/.test(result.stderr);
        if (!sentBefore) assert.doesNotMatch(result.stderr, HUMAN_WORDS, `the session can clear this itself: ${result.stderr}`);
      });
    }
  }
});

// Where the plan lives decides whether pb's writes into it (a task's tick here, a unit's PR: line at publish) can be left
// uncommitted. An ignored plan never is. A tracked one would be: the tick dirties the tree that publish and the next unit
// need clean, and the PR: line is written after the PR's head is pushed, so no commit of the PR can carry it. pb works
// only from an untracked plan: a tracked one is copied once into the git-ignored plan store, and pb works from the copy.
describe("where the plan lives", IN_PARALLEL, () => {
  test("an ignored plan is ticked and the tree stays clean", () => {
    const repo = untouchedPlanRepo();

    ok(repo);

    assert.match(planOf(repo), /- \[x\] \*\*Task 2: The second task\*\*/);
    assert.equal(status(repo), "", "nothing is left uncommitted");
  });

  test("a plan git tracks is copied once into the plan store, which is ticked: the tracked file and the tree stay as they were", () => {
    const repo = makeRepo({ ledger: planLedger(), tracked: { [PLAN_PATH]: PLAN_TEXT } });

    ok(repo);

    assert.equal(planOf(repo), PLAN_TEXT, "the tracked plan is untouched");
    assert.match(readFileSync(join(repo.dir, ".pairingbuddy", "plans", "plan", "plan.md"), "utf8"), /- \[x\] \*\*Task 2: The second task\*\*/);
    assert.equal(status(repo), "");
  });

  // Planned at the repo root, run in a worktree: a plan git does not track has no copy in a linked worktree, so pb reads
  // the main checkout's, through git's common dir.
  test("a plan only in the main checkout is read there when pb runs in a linked worktree", () => {
    const repo = makeRepo({ untracked: { [PLAN_PATH]: PLAN_TEXT } });
    const worktree = join(makeDir("pb-plan-wt-"), "unit");
    git(repo.dir, "worktree", "add", "-q", "-b", "unit", worktree);

    const result = spawnSync("node", [CLI, "plan", "next", PLAN_PATH, "--dry-run"], { cwd: worktree, encoding: "utf8", env: env() });

    assert.equal(result.status, 0, result.stderr);
    assert.match(JSON.parse(result.stdout).problems.join("; "), new RegExp(TITLE), "the main checkout's plan was read");
  });

  test("pb plan next works from the copy of a tracked plan", () => {
    const repo = makeRepo({ tracked: { [PLAN_PATH]: PLAN_TEXT } });

    const result = pb(repo, "plan", "next", PLAN_PATH, "--dry-run");

    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(join(repo.dir, ".pairingbuddy", "plans", "plan", "plan.md"), "utf8"), PLAN_TEXT);
  });
});

// Live gap (#232): the safety net's send-back for behaviour it handed to the build was refused, the stage went on to docs
// and finish, and the behaviour stayed unwritten: the task ended on findings left as is. An edge gap no test went RED,
// then GREEN for keeps the task from ending (shared-node/edge-behaviour.mjs): the run goes back to the build within the
// send-back cap, then the unit is set aside with the gap's evidence.
describe("behaviour handed back to the build and never built", IN_PARALLEL, () => {
  const BUILD = "code-tdd";
  const BUILT_ROUTE = {
    ...FINISHED,
    taskType: "new_feature",
    stages: [{ name: "code-scenarios", status: "done", attempt: 1 }, { name: BUILD, status: "done", attempt: 1 }, { name: NET, status: "done", attempt: 1 }],
    gates: { "G:scenarios": { source: "auto" }, [GATE]: { source: "auto" } },
  };
  const nextStageOf = (ledger) => ["intake", "code-scenarios", BUILD, NET].find((name) => ledger.stages.find((stage) => stage.name === name)?.status !== "done");
  const GAP = { id: "edge-1", text: "the totals row", from: { stage: NET, attempt: 1, step: "fix" }, refused: true, handed: { stage: BUILD, attempt: 1, times: 1 } };
  // An open unit, which keeps the task's record and its questions for G:publish. Returns its reader.
  test("sends the run back to the build until that stalls, then ends with the gap as a doubt at publish; a route with no build ends so at once", () => {
    const repo = makeRepo({ ledger: { ...BUILT_ROUTE, tests: { edgeGaps: [GAP] } } });

    assertRefused(taskEnd(repo), /the totals row.*sent back to the build/s);
    assertRunKept(repo);
    const sent = repo.ledger();
    assert.deepEqual(sent.sentBack.map(({ from, to }) => [from, to]), [["task end: edge gaps", BUILD]]);
    assert.equal(nextStageOf(sent), BUILD, "the build runs again, then the safety net");
    assert.notEqual(sent.stages.find(({ name }) => name === NET).status, "done");
    assert.equal(sent.stop, null);

    // The build ran again and still wrote no test for it, each time: once the send-backs stall, the human decides at publish.
    const finishAgain = () => {
      const now = repo.ledger();
      writeLedger(repo.ledgerPath, { ...now, stage: FINISHED.stage, gates: { ...now.gates, ...BUILT_ROUTE.gates }, stages: now.stages.map((stage) => ({ ...stage, status: "done" })) });
    };
    for (let n = 2; n < STALL_AFTER; n += 1) {
      finishAgain();
      assertRefused(taskEnd(repo), /sent back to the build/);
    }
    finishAgain();
    const unit = withUnit(repo);
    assert.equal(ok(repo).ok, true);
    const [record] = unit().tasks;
    assert.deepEqual(record.edgeGaps.map(({ id, built, doubt }) => [id, built, doubt]), [["edge-1", false, "the build's send-backs for this task are spent"]]);
    assert.ok(unit().questions.some(({ gate, ambiguity }) => gate === "G:publish" && /edge-1: the totals row/.test(ambiguity) && /Keep the work/.test(ambiguity)));

    const noBuild = makeRepo({ ledger: { ...FINISHED, tests: { edgeGaps: [{ id: GAP.id, text: GAP.text, from: { stage: CONFIG, attempt: 1, step: "config" } }] } } });
    const noBuildUnit = withUnit(noBuild);
    assert.equal(ok(noBuild).ok, true);
    assert.ok(noBuildUnit().questions.some(({ ambiguity }) => /the totals row[\s\S]*no build/.test(ambiguity)));
  });

  // Progress rules 3 and 5: an undone gap sends the run back to the stage workRoute names for it, and to no other. Live
  // (#447): an accepted repair the fixer does, still undone at task end, sent the run back to the build, handed nothing.
  test("an undone gap sends the run back to the stage its route names: the fixer's to the safety net, any build gap to the build", () => {
    const repair = { id: "edge-2", text: "rename orders to widgetOrders", from: { stage: NET, attempt: 1, step: "decision" } };
    const fixerOnly = makeRepo({ ledger: { ...BUILT_ROUTE, tests: { edgeGaps: [repair] } } });

    assertRefused(taskEnd(fixerOnly), /rename orders to widgetOrders.*sent back to the safety-net review/s);
    const sent = fixerOnly.ledger();
    assert.deepEqual(sent.sentBack.map(({ from, to }) => [from, to]), [["task end: edge gaps", NET]]);
    assert.equal(nextStageOf(sent), NET, "the build is handed nothing, so it does not run again");

    const mixed = makeRepo({ ledger: { ...BUILT_ROUTE, tests: { edgeGaps: [repair, GAP] } } });
    assertRefused(taskEnd(mixed), /sent back to the build/);
    assert.equal(nextStageOf(mixed.ledger()), BUILD, "the build goes first, then the safety net");
  });

  // Live, build unit T12d (Task 134): pb status listed edge-2's test as already passed, and pb task end refused the task as
  // tests-not-built on edge-2. Both read one rule now (edgeGapStates).
  test("a gap whose new test passed at once, proven to fail under its mutation, is built for pb status and for the task's end alike", () => {
    const row = { test_id: "t1", test_case_id: GAP.id, scenario_id: GAP.id, runner_id: "fake", test_file: "tests/totals.test.mjs", test_function: "totals row sums the lines" };
    const proof = { files: ["src/totals.mjs"], ref: "b".repeat(40), what: "before the task", mutation: "before", exitCode: 1, excerpt: "1 failed" };
    const repo = makeRepo({ ledger: { ...BUILT_ROUTE, tests: { edgeGaps: [GAP], perTest: { t1: { covered: { stage: BUILD, attempt: 1, done: true, after: { test_id: "t0" }, proof } } } } } });
    writeFileSync(join(repo.taskDir, "artifacts", `${BUILD}.create-test-placeholders.-.r1.a1.json`), JSON.stringify({ pb_key: `${BUILD}.create-test-placeholders.-.r1.a1`, tests: [row] }));
    mkdirSync(join(repo.dir, "tests"), { recursive: true });
    writeFileSync(join(repo.dir, "tests", "totals.test.mjs"), 'it("totals row sums the lines", () => {\n  expect(totals([1, 2])).toBe(3);\n});\n');
    git(repo.dir, "add", "tests/totals.test.mjs");
    git(repo.dir, "commit", "-q", "-m", "test: totals");
    greenAtHead(repo);

    const status = pb(repo, "status", "--json");
    assert.equal(status.status, 0, status.stderr);
    assert.deepEqual(JSON.parse(status.stdout).edgeGaps, [{ id: GAP.id, text: GAP.text, built: true }]);
    assert.equal(ok(repo).ok, true);
  });
});

// Live, plan task 132a (2026-12-17): its acceptance line "No `.py` file remains in the repo." was unmet, and pb ticked
// the task anyway. The end judges every done condition the task states before any box is ticked (done-conditions.mjs).
describe("the task's stated done conditions", IN_PARALLEL, () => {
  const TASK = "Move the suite to node\n\n**Acceptance criteria:**\n- No `.py` file remains in the repo.\n- The docs read well.";

  test("an unmet one sends the run back to the safety net until that stalls, naming the condition and the files left, then is a doubt at publish", () => {
    const repo = makeRepo({ tracked: { "left.py": "x = 1\n" }, ledger: { ...FINISHED, task: TASK } });

    assertRefused(taskEnd(repo), /"No `\.py` file remains in the repo\." \(1 file still matches: left\.py\).*sent back to the safety-net review/s);
    assertRunKept(repo);
    assert.deepEqual(repo.ledger().sentBack.map(({ from, to }) => [from, to]), [["task end: done conditions", NET]]);
    assert.notEqual(repo.ledger().stages.find(({ name }) => name === NET).status, "done", "the safety net runs again");

    // The safety net ran again and left the file, each time: once the send-backs stall, the task ends with the condition a
    // doubt G:publish lists, never a stop.
    const finishAgain = () => {
      const now = repo.ledger();
      writeLedger(repo.ledgerPath, { ...now, stage: FINISHED.stage, gates: { ...now.gates, ...FINISHED.gates }, stages: now.stages.map((stage) => ({ ...stage, status: "done" })) });
    };
    for (let n = 2; n < STALL_AFTER; n += 1) {
      finishAgain();
      assertRefused(taskEnd(repo), /sent back to the safety-net review/);
    }
    finishAgain();
    const unit = withUnit(repo);
    assert.equal(ok(repo).ok, true);
    assert.ok(unit().questions.some(({ gate, ambiguity }) => gate === "G:publish" && /No `\.py` file remains in the repo\..*left\.py/.test(ambiguity)));
  });

  // Only the human says a task meant to remove tests: a smaller suite ends the task as a doubt G:publish lists, never a red.
  test("a full suite that runs fewer tests lets the task end, with the shrink a doubt at publish", () => {
    const shrank = [{ kind: "count", before: 12, after: 10, text: "the suite runs 2 fewer tests: 12 before the task, 10 now (fake 12 → 10)" }];
    const seeded = makeRepo();
    const full = { ...seeded.ledger().tests.full, shrank };
    writeLedger(seeded.ledgerPath, { ...seeded.ledger(), task: "Tidy the reader. Remove the stale tests.", tests: { ...seeded.ledger().tests, full } });
    const unit = withUnit(seeded);

    const printed = ok(seeded);

    assert.match(printed.suiteShrank, /^the suite runs 2 fewer tests: /);
    assert.ok(unit().questions.some(({ gate, ambiguity }) => gate === "G:publish" && /^the suite runs 2 fewer tests: .*Did the task mean to remove these tests\?$/.test(ambiguity)), JSON.stringify(unit().questions));
  });

  test("met ones let the task end, and the end lists every condition with its evidence", () => {
    const repo = makeRepo({ ledger: { ...FINISHED, task: TASK } });

    const printed = ok(repo);

    assert.deepEqual(printed.doneConditions.map(({ condition, met }) => [condition, met]), [["No `.py` file remains in the repo.", true], ["The docs read well.", null]]);
  });
});
