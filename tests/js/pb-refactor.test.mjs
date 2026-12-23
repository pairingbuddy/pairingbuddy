// Task 48: pb checkpoint --step refactor, the per-cycle refactor of new_feature. Every test drives the real CLI as a
// subprocess in a temp git repo. The test command is a small node script that logs its argv and exits with the code
// .git/outcomes.json holds for its first argument, or 5 when that names nothing, as pytest does for "no tests".
//
// Output contract: a refactor-code or refactor-tests key, naming the test of its cycle. The step commits the listed
// paths as one fix group, typed refactor, or test when every path is in a test_directory. Before the commit it runs
// every test of the task that is closed (RED and GREEN done, or covered), each by its own selector, and all must pass.
// A change that breaks one is refused with nothing committed, and the run lands in ledger.tests.refactor. A step with
// no change runs no test and makes no commit. Only new_feature refactors per cycle.
import "./isolated-tmpdir.mjs";
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const STAGE = "code-tdd";
const ATTEMPT = 1;
const TESTS_KEY = `${STAGE}.create-test-placeholders.-.r1.a${ATTEMPT}`;
const codeKey = (id = "t1", round = 1) => `${STAGE}.refactor-code.${id}.r${round}.a${ATTEMPT}`;
const testsKey = (id = "t1", round = 1) => `${STAGE}.refactor-tests.${id}.r${round}.a${ATTEMPT}`;
const RUNS = join(".git", "test-runs.log");
const IN_PARALLEL = { concurrency: 8 };
const ISOLATED_GIT = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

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
const gitEnv = () => ({ ...process.env, ...ISOLATED_GIT, HOME: NO_HOME, XDG_CONFIG_HOME: NO_HOME });
const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: gitEnv(), stdio: ["ignore", "pipe", "pipe"] }).trim();

const FAKE_TESTS = `
import { appendFileSync, readFileSync } from "node:fs";
const argv = process.argv.slice(2);
appendFileSync(${JSON.stringify(RUNS)}, JSON.stringify(argv) + "\\n");
const outcomes = JSON.parse(readFileSync(".git/outcomes.json", "utf8"));
// Several selectors are one batch: it fails with the first failing test's code, or 5 when one names nothing.
const codes = argv.map((selected) => (Object.hasOwn(outcomes, selected) ? outcomes[selected] : 5));
console.log("ran " + argv.join(" "));
process.exit(argv.length === 0 ? 5 : codes.find((code) => code !== 0) ?? 0);
`;

const CONFIG = { source_directory: ".", runners: { fake: { name: "fake", command: "node fake.mjs", test_directory: "tests", file_pattern: "*.mjs", run_args: [], selector_template: ["{test_file}::{test_function}"] } }, default_runner: "fake" };
const row = (test_id) => ({ test_id, test_case_id: "c", scenario_id: "s", runner_id: "fake", test_file: "tests/a.mjs", test_function: test_id });
const closed = { selector: {}, red: { done: true }, green: { done: true } };
const coveredRow = { selector: {}, red: { done: false }, covered: { done: true } };

function makeRepo({ taskType = "new_feature", rows = [row("t1")], perTest = { t1: closed }, outcomes = { "tests/a.mjs::t1": 0 } } = {}) {
  const dir = makeDir("pb-refactor-");
  git(dir, "init", "-q", "-b", "feature");
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "user.email", "test@example.com");
  mkdirSync(join(dir, "tests"));
  writeFileSync(join(dir, "tests", "a.mjs"), "real test\n");
  writeFileSync(join(dir, "src.mjs"), "code\n");
  writeFileSync(join(dir, "fake.mjs"), FAKE_TESTS);
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "seed");
  writeFileSync(join(dir, ".git", "outcomes.json"), JSON.stringify(outcomes));
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "run", ".gitignore"), "*\n");
  const configText = JSON.stringify(CONFIG);
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), configText);
  const ledgerPath = join(taskDir, "ledger.json");
  writeLedger(ledgerPath, {
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType,
    owner: { sessionId: null, lastSeen: null }, task: "Task 48", plan: { path: "", title: "" },
    configHash: createHash("sha256").update(configText).digest("hex"), policy: { mode: "", source: "" },
    stage: { name: STAGE, status: "active", runId: "wf_1", attempt: ATTEMPT, startedAt: null },
    stages: [], gates: {}, tests: { perTest }, commits: [], retries: {}, spend: { agents: 0, tokens: 0 }, stop: null, needsHuman: null,
  });
  writeArtifact({ taskDir }, TESTS_KEY, { pb_key: TESTS_KEY, ambiguity: "", commit_subject: "add placeholders", files_changed: [], tests: rows });
  return {
    dir, taskDir,
    ledger: () => readLedger(ledgerPath),
    head: () => git(dir, "rev-parse", "HEAD"),
    message: () => git(dir, "log", "-1", "--format=%s"),
    committed: () => git(dir, "show", "--name-only", "--format=", "HEAD").split("\n").filter(Boolean).sort(),
    runs: () => (existsSync(join(dir, RUNS)) ? readFileSync(join(dir, RUNS), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []),
    write: (name, text) => writeFileSync(join(dir, name), text),
  };
}

function writeArtifact({ taskDir }, key, content) {
  writeFileSync(join(taskDir, "artifacts", `${key}.json`), JSON.stringify(content));
}

const fixed = (repo, key, files, subject = "name the discount rule") => writeArtifact(repo, key, { pb_key: key, ambiguity: "", commit_subject: subject, files_changed: files });

function refactor(repo, key) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, "checkpoint", "--step", "refactor", "--from", key], { cwd: repo.dir, encoding: "utf8", timeout: 30_000, env: gitEnv() });
  return { code: status, stdout, stderr };
}

function assertPasses(result) {
  assert.equal(result.code, 0, `succeeds, stderr: ${result.stderr}`);
  return JSON.parse(result.stdout);
}

function assertRefused(repo, seed, result, pattern) {
  assert.equal(result.code, 1, `exits 1: stdout ${result.stdout}, stderr ${result.stderr}`);
  assert.equal(result.stdout, "", "prints no result");
  assert.match(result.stderr, pattern);
  assert.doesNotMatch(result.stderr, /unexpected failure/, "it is not a crash");
  assert.equal(repo.head(), seed, "no commit was made");
}

describe("pb checkpoint --step refactor", IN_PARALLEL, () => {
  test("a code fix group commits as refactor once the task's tests still pass", () => {
    const repo = makeRepo();
    repo.write("src.mjs", "cleaner code\n");
    fixed(repo, codeKey(), ["src.mjs"]);

    const done = assertPasses(refactor(repo, codeKey()));

    assert.equal(done.committed, true);
    assert.equal(repo.message(), "refactor: name the discount rule");
    assert.deepEqual(repo.committed(), ["src.mjs"]);
    assert.deepEqual(repo.runs(), [["tests/a.mjs::t1"]], "the task's test ran, by its selector");
    assert.deepEqual(repo.ledger().commits, [repo.head()]);
    assert.equal(repo.ledger().tests.refactor.passed, true);
    assert.equal(repo.ledger().tests.refactor.head, git(repo.dir, "rev-parse", "HEAD~1"), "the run is bound to the commit it ran on");
    assert.deepEqual(repo.ledger().checkpoints.map(({ step, key, committed }) => ({ step, key, committed })), [{ step: "refactor", key: codeKey(), committed: true }]);
  });

  test("a fix group that changes only tests commits as test", () => {
    const repo = makeRepo();
    repo.write("tests/a.mjs", "clearer test\n");
    fixed(repo, testsKey(), ["tests/a.mjs"], "test: name the arrange step");

    assertPasses(refactor(repo, testsKey()));

    assert.equal(repo.message(), "test: name the arrange step");
  });

  test("the type comes from the paths, so a code agent's test-only change is test too", () => {
    const repo = makeRepo();
    repo.write("tests/a.mjs", "clearer test\n");
    fixed(repo, codeKey(), ["tests/a.mjs"], "refactor: share the fixture");

    assertPasses(refactor(repo, codeKey()));

    assert.equal(repo.message(), "test: share the fixture");
  });

  test("a group that touches code and tests commits as refactor", () => {
    const repo = makeRepo();
    repo.write("tests/a.mjs", "clearer test\n");
    repo.write("src.mjs", "cleaner code\n");
    fixed(repo, codeKey(), ["src.mjs", "tests/a.mjs"]);

    assertPasses(refactor(repo, codeKey()));

    assert.equal(repo.message(), "refactor: name the discount rule");
    assert.deepEqual(repo.committed(), ["src.mjs", "tests/a.mjs"]);
  });

  test("a fix that breaks a test of the task is refused: the red batch runs again test by test, and the failed run is in the ledger", () => {
    const repo = makeRepo({ rows: [row("t1"), row("t2")], perTest: { t1: closed, t2: closed }, outcomes: { "tests/a.mjs::t1": 0, "tests/a.mjs::t2": 1 } });
    const seed = repo.head();
    repo.write("src.mjs", "broken code\n");
    fixed(repo, codeKey("t2"), ["src.mjs"]);

    assertRefused(repo, seed, refactor(repo, codeKey("t2")), /test t2 \(t2 in tests\/a\.mjs\) failed with exit code 1/);

    assert.deepEqual(repo.runs(), [["tests/a.mjs::t1", "tests/a.mjs::t2"], ["tests/a.mjs::t1"], ["tests/a.mjs::t2"]]);
    assert.equal(repo.ledger().tests.refactor.passed, false);
    assert.deepEqual(repo.ledger().tests.refactor.runs.map(({ exitCode }) => exitCode), [0, 1]);
    assert.equal(repo.ledger().checkpoints, undefined, "a refused step is no evidence");
  });

  test("the refusal names each failing test and gives its output, so the next try knows what broke", () => {
    const repo = makeRepo({ rows: [row("t1"), row("t2")], perTest: { t1: closed, t2: closed }, outcomes: { "tests/a.mjs::t1": 1, "tests/a.mjs::t2": 0 } });
    repo.write("src.mjs", "broken code\n");
    fixed(repo, codeKey("t2"), ["src.mjs"]);

    const { stderr } = refactor(repo, codeKey("t2"));

    assert.match(stderr, /test t1 \(t1 in tests\/a\.mjs\) failed with exit code 1/, stderr);
    assert.match(stderr, /ran tests\/a\.mjs::t1/, "its output excerpt follows");
    assert.doesNotMatch(stderr, /test t2 /, "a passing test is not named");
  });

  test("the closed tests run as one batch, one process: a covered test of the task runs too, and a test still at its placeholder does not", () => {
    const repo = makeRepo({ rows: [row("t1"), row("t2"), row("t3")], perTest: { t1: closed, t2: coveredRow, t3: { selector: {}, red: { done: true } } }, outcomes: { "tests/a.mjs::t1": 0, "tests/a.mjs::t2": 0, "tests/a.mjs::t3": 1 } });
    repo.write("src.mjs", "cleaner code\n");
    fixed(repo, codeKey(), ["src.mjs"]);

    assertPasses(refactor(repo, codeKey()));

    assert.deepEqual(repo.runs(), [["tests/a.mjs::t1", "tests/a.mjs::t2"]]);
    assert.equal(repo.ledger().tests.refactor.passed, true);
  });

  test("a group with no change makes no commit and runs no test", () => {
    const repo = makeRepo();
    const seed = repo.head();
    fixed(repo, codeKey(), []);

    const done = assertPasses(refactor(repo, codeKey()));

    assert.equal(done.committed, false);
    assert.equal(repo.head(), seed);
    assert.deepEqual(repo.runs(), []);
    assert.deepEqual(repo.ledger().checkpoints.map(({ committed }) => committed), [false]);
  });

  test("a listed file that did not change is a group with no change", () => {
    const repo = makeRepo();
    const seed = repo.head();
    fixed(repo, codeKey(), ["src.mjs"]);

    assert.equal(assertPasses(refactor(repo, codeKey())).committed, false);
    assert.equal(repo.head(), seed);
  });

  test("bug_fix has no per-cycle refactor, so the step is refused", () => {
    const repo = makeRepo({ taskType: "bug_fix" });
    const seed = repo.head();
    repo.write("src.mjs", "cleaner code\n");
    fixed(repo, codeKey(), ["src.mjs"]);

    assertRefused(repo, seed, refactor(repo, codeKey()), /new_feature/);
    assert.deepEqual(repo.runs(), []);
  });

  test("a cycle whose GREEN is not done has nothing to refactor yet", () => {
    const repo = makeRepo({ perTest: { t1: { selector: {}, red: { done: true } } } });
    const seed = repo.head();
    repo.write("src.mjs", "cleaner code\n");
    fixed(repo, codeKey(), ["src.mjs"]);

    assertRefused(repo, seed, refactor(repo, codeKey()), /t1 has no GREEN/);
  });

  test("refactor-tests changes tests alone", () => {
    const repo = makeRepo();
    const seed = repo.head();
    repo.write("src.mjs", "cleaner code\n");
    fixed(repo, testsKey(), ["src.mjs"]);

    assertRefused(repo, seed, refactor(repo, testsKey()), /outside the test_directory/);
  });

  for (const [name, key] of [["a finder's key", `${STAGE}.identify-code-issues.t1.r1.a1`], ["a GREEN key", `${STAGE}.implement-code.t1.r1.a1`]]) {
    test(`${name} is refused`, () => {
      const repo = makeRepo();
      const seed = repo.head();
      repo.write("src.mjs", "cleaner code\n");
      fixed(repo, key, ["src.mjs"]);

      assertRefused(repo, seed, refactor(repo, key), /takes role refactor-code or refactor-tests/);
    });
  }

  test("a key that names no test is refused", () => {
    const repo = makeRepo();
    const key = `${STAGE}.refactor-code.-.r1.a1`;
    fixed(repo, key, ["src.mjs"]);

    assertRefused(repo, repo.head(), refactor(repo, key), /names no test/);
  });
});

// A refactor-tests fix may rename a test or split it in two. It declares that in its return's `renamed`, so pb selects
// each test by its new name from then on. Without it, the old name selects nothing and the fix is refused.
describe("pb checkpoint --step refactor with renamed tests", IN_PARALLEL, () => {
  const renamedFix = (repo, key, renamed, files = ["tests/a.mjs"]) => writeArtifact(repo, key, { pb_key: key, ambiguity: "", commit_subject: "test: name the rule", files_changed: files, renamed });

  test("a declared rename commits, and the test runs by its new name", () => {
    const repo = makeRepo({ outcomes: { "tests/a.mjs::bills_two_minutes": 0 } });
    repo.write("tests/a.mjs", "renamed test\n");
    renamedFix(repo, testsKey(), [{ test_id: "t1", to: [{ test_function: "bills_two_minutes" }] }]);

    const done = assertPasses(refactor(repo, testsKey()));

    assert.equal(done.committed, true);
    assert.deepEqual(repo.runs(), [["tests/a.mjs::bills_two_minutes"]], "the new name selects the test");
  });

  test("a rename that differs from the file's name only in letter case is refused, naming the file's spelling", () => {
    const repo = makeRepo({ outcomes: { "tests/a.mjs::Bills_Two_Minutes": 0 } });
    repo.write("tests/a.mjs", "def bills_two_minutes():\n    pass\n");
    renamedFix(repo, testsKey(), [{ test_id: "t1", to: [{ test_function: "Bills_Two_Minutes" }] }]);

    assertRefused(repo, repo.head(), refactor(repo, testsKey()), /Bills_Two_Minutes.*declares it as bills_two_minutes/s);
  });

  test("a later fix group runs the renamed test by its new name too", () => {
    const repo = makeRepo({ outcomes: { "tests/a.mjs::bills_two_minutes": 0 } });
    repo.write("tests/a.mjs", "renamed test\n");
    renamedFix(repo, testsKey(), [{ test_id: "t1", to: [{ test_function: "bills_two_minutes" }] }]);
    assertPasses(refactor(repo, testsKey()));
    repo.write("src.mjs", "cleaner code\n");
    fixed(repo, codeKey("t1", 2), ["src.mjs"]);

    assertPasses(refactor(repo, codeKey("t1", 2)));

    assert.deepEqual(repo.runs().at(-1), ["tests/a.mjs::bills_two_minutes"]);
  });

  test("a declared split runs each new test, and the task keeps both as closed tests", () => {
    const repo = makeRepo({ outcomes: { "tests/a.mjs::bills_61s_as_2": 0, "tests/a.mjs::bills_59s_as_1": 0 } });
    repo.write("tests/a.mjs", "two tests\n");
    renamedFix(repo, testsKey(), [{ test_id: "t1", to: [{ test_function: "bills_61s_as_2" }, { test_function: "bills_59s_as_1" }] }]);

    assertPasses(refactor(repo, testsKey()));

    assert.deepEqual(repo.runs(), [["tests/a.mjs::bills_61s_as_2", "tests/a.mjs::bills_59s_as_1"]]);
    const { perTest } = repo.ledger().tests;
    assert.deepEqual(Object.keys(perTest).sort(), ["t1", "t1-2"]);
    assert.equal(perTest["t1-2"].selector.test_function, "bills_59s_as_1");
    assert.equal(perTest["t1-2"].green.done, true);
  });

  test("an undeclared rename is refused, and the refusal tells the fixer to declare it", () => {
    const repo = makeRepo({ outcomes: { "tests/a.mjs::bills_two_minutes": 0 } });
    const seed = repo.head();
    repo.write("tests/a.mjs", "renamed test\n");
    fixed(repo, testsKey(), ["tests/a.mjs"]);

    const result = refactor(repo, testsKey());

    assertRefused(repo, seed, result, /renamed or split a test, declare it in `renamed`/);
  });

  test("a rename of a test the task does not have is refused", () => {
    const repo = makeRepo();
    const seed = repo.head();
    repo.write("tests/a.mjs", "renamed test\n");
    renamedFix(repo, testsKey(), [{ test_id: "t9", to: [{ test_function: "bills_two_minutes" }] }]);

    assertRefused(repo, seed, refactor(repo, testsKey()), /renames test t9, which is no closed test of this task/);
  });
});

// A fixer that says twice what blocks it (a finding only another step could fix) is not retried a third time, and its
// findings are not worth a stop: the change is undone and the findings left as is, with the blocker kept for the human.
describe("a refactor fixer that names a blocker twice", IN_PARALLEL, () => {
  const blockedFix = (repo, round, ambiguity) => {
    repo.write("src.mjs", `broken code ${round}\n`);
    writeArtifact(repo, codeKey("t2", round), { pb_key: codeKey("t2", round), ambiguity, commit_subject: "name the discount rule", files_changed: ["src.mjs"] });
    return refactor(repo, codeKey("t2", round));
  };

  test("the second refused try is undone and its findings left as is, and the run goes on", () => {
    const repo = makeRepo({ rows: [row("t1"), row("t2")], perTest: { t1: closed, t2: closed }, outcomes: { "tests/a.mjs::t1": 0, "tests/a.mjs::t2": 1 } });
    const seed = repo.head();
    assertRefused(repo, seed, blockedFix(repo, 1, "the finding needs t2 to expect the new name, and only a tests fixer may change it"), /tests failed/);

    const done = assertPasses(blockedFix(repo, 2, "t2 still expects the old name"));

    assert.equal(done.committed, false);
    assert.equal(done.leftAsIs, true);
    assert.match(done.blocker, /t2 still expects the old name/);
    assert.equal(repo.head(), seed, "nothing was committed");
    assert.equal(readFileSync(join(repo.dir, "src.mjs"), "utf8"), "code\n", "the fixer's change is undone");
    assert.equal(repo.ledger().stop, null, "the run goes on");
  });

  // The one futility rule, for every step: a try that repeats the refusal before it while nothing that feeds the step
  // changed brings nothing new, so the step's tries end at once (live, 2026-12-22: the same refusal came back about 110 times).
  test("a try refused the same way as the one before, on the same tree, ends the step's tries", () => {
    const repo = makeRepo({ rows: [row("t1"), row("t2")], perTest: { t1: closed, t2: closed }, outcomes: { "tests/a.mjs::t1": 0, "tests/a.mjs::t2": 1 } });
    const seed = repo.head();
    const sameFix = (round) => {
      repo.write("src.mjs", "broken code\n");
      fixed(repo, codeKey("t2", round), ["src.mjs"]);
      return refactor(repo, codeKey("t2", round));
    };
    assertRefused(repo, seed, sameFix(1), /tests failed/);

    const done = assertPasses(sameFix(2));

    assert.equal(done.leftAsIs, true, "left as is on the second try, not the third");
    assert.equal(repo.head(), seed, "nothing was committed");
    assert.equal(repo.ledger().stop, null, "the run goes on");
  });
});
