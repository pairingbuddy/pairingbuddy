// Task 44: pb checkpoint --step placeholders|red|green, and what stage finish and the report make of it. Every test drives
// the real CLI as a subprocess in a temp git repo. The test command is a small node script that logs its argv and exits
// with the code .git/outcomes.json holds for its first argument, or 5 when that names nothing, as pytest does for "no
// tests". Given a bare file it exits 1 when any test in that file fails, which is what a per-file selection would see.
//
// Output contract: a step prints {ok, step, key, committed, ...} and exits 0. A test that does not meet its step is a
// refusal: exit 1, no commit, and the run lands in ledger.tests.perTest[id][step] with done: false.
// ledger.tests.perTest[id] = { selector: {runner_id, test_file, test_function}, red, green }, where red and green are
// { stage, attempt, passed, done, exitCodes, timedOut, excerpt, head, sha }. done is true once the step's commit landed, or
// there was nothing to commit. A test that passes at RED after an earlier GREEN of this task gets covered in place of a
// GREEN: { stage, attempt, done, exitCodes, timedOut, excerpt, head, sha, after: { test_id, sha } }.
import { STALL_AFTER } from "../../shared-node/limits.mjs";
import "./isolated-tmpdir.mjs";
import { after, describe } from "node:test";
import { test } from "./test-parts.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { readLedger, updateLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { pbJson } from "./pb-json.mjs";
import { copyDirs } from "./cli-repo-fixture.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const STAGE = "code-tdd";
const ATTEMPT = 2;
const TESTS_KEY = `${STAGE}.create-test-placeholders.-.r1.a${ATTEMPT}`;
const redKey = (id = "t1", round = 1, attempt = ATTEMPT) => `${STAGE}.implement-tests.${id}.r${round}.a${attempt}`;
const greenKey = (id = "t1", round = 1, attempt = ATTEMPT) => `${STAGE}.implement-code.${id}.r${round}.a${attempt}`;
const RUNS = join(".git", "test-runs.log");
const IN_PARALLEL = { concurrency: 8 };
const ISOLATED_GIT = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const PYTEST_TEMPLATE = ["{test_file}::{test_function}"];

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
import { appendFileSync, existsSync, readFileSync } from "node:fs";
const argv = process.argv.slice(2);
appendFileSync(${JSON.stringify(RUNS)}, JSON.stringify(argv) + "\\n");
const outcomes = JSON.parse(readFileSync(".git/outcomes.json", "utf8"));
const [selected] = argv;
// A failing run names what it ran as failing, as a real runner names a failing test (pytest's FAILED line).
const exit = (code) => { if (code !== 0 && code !== 5) console.log("FAILED " + argv.join(" ")); process.exit(code); };
// An outcome { while: { file: text } } passes only while each file holds its text: a test of that code, which fails once
// pb's proof puts the code back as it was.
const holds = (files) => Object.entries(files).every(([file, text]) => { try { return readFileSync(file, "utf8") === text; } catch { return false; } });
// An outcome { skipUnless: "VAR", then: outcome } skips the test unless VAR is set, as describe.skipIf(!process.env.VAR)
// does: the run passes saying it skipped it. With VAR set it is the then outcome.
// A skipUnless of "file:<path>" skips unless that file exists: a service a setup command starts.
const given = (name) => (name.startsWith("file:") ? existsSync(name.slice(5)) : Boolean(process.env[name]));
const skips = (outcome) => typeof outcome === "object" && outcome !== null && typeof outcome.skipUnless === "string" && !given(outcome.skipUnless);
// An outcome { spawns: "<program>" } fails before any assertion, as a test that starts a program the machine lacks does.
const exitOf = (outcome) => (typeof outcome?.spawns === "string" ? 1 : skips(outcome) ? 0 : typeof outcome === "object" && outcome !== null && typeof outcome.skipUnless === "string" ? exitOf(outcome.then) : typeof outcome === "object" && outcome !== null ? (holds(outcome.while) ? 0 : 1) : outcome);
for (const one of argv) if (typeof outcomes[one]?.spawns === "string") console.log("Error: spawnSync " + outcomes[one].spawns + " ENOENT");
for (const one of argv) if (skips(outcomes[one])) console.log(one + " SKIPPED (needs " + outcomes[one].skipUnless + ")");
const codeOf = (one) => {
  const inFile = Object.entries(outcomes).filter(([name]) => name.startsWith(one + "::")).map(([, outcome]) => exitOf(outcome));
  if (inFile.includes("broken")) return "broken";
  if (inFile.length > 0) return inFile.some((code) => code !== 0) ? 1 : 0;
  return Object.hasOwn(outcomes, one) ? exitOf(outcomes[one]) : 5;
};
const codes = argv.map(codeOf);
// An outcome "broken": the test's file does not load, so the run fails naming its file and no test, as a syntax error does.
if (codes.includes("broken")) { console.log("SyntaxError: Unexpected identifier in tests/a.mjs"); console.log("FAILED tests/a.mjs"); process.exit(1); }
console.log("ran " + selected);
// Several selectors are one batch: it fails with the first failing one's code, or 5 when one names nothing.
exit(argv.length === 0 ? 5 : codes.find((code) => code !== 0) ?? 0);
`;

const runner = (over) => ({ name: "fake", command: "node fake.mjs", test_directory: "tests", file_pattern: "*.mjs", run_args: [], selector_template: PYTEST_TEMPLATE, ...over });
const config = (over) => ({ source_directory: ".", runners: { fake: runner(over) }, default_runner: "fake" });
const row = (test_id = "t1", over) => ({ test_id, test_case_id: "c", scenario_id: "s", runner_id: "fake", test_file: "tests/a.mjs", test_function: test_id, ...over });

// The seed commit is the same for every test, so git builds it once and each test copies it (copyDirs).
let seed = null;
function seedRepo() {
  if (seed !== null) return seed;
  const dir = makeDir("pb-red-green-seed-");
  git(dir, "init", "-q", "-b", "feature");
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "user.email", "test@example.com");
  mkdirSync(join(dir, "tests"));
  writeFileSync(join(dir, "tests", "a.mjs"), "placeholder\n");
  writeFileSync(join(dir, "src.mjs"), "seed\n");
  writeFileSync(join(dir, "fake.mjs"), FAKE_TESTS);
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "seed");
  seed = { dir, remoteDir: null };
  return seed;
}

function makeRepo({ runnerConfig, outcomes = { "tests/a.mjs::t1": 1 }, rows = [row()], taskType = "bug_fix", ledger = {} } = {}) {
  const { dir } = copyDirs(seedRepo());
  writeFileSync(join(dir, ".git", "outcomes.json"), JSON.stringify(outcomes));
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "run", ".gitignore"), "*\n");
  const configText = JSON.stringify(config(runnerConfig));
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), configText);
  const ledgerPath = join(taskDir, "ledger.json");
  writeLedger(ledgerPath, {
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType,
    owner: { sessionId: null, lastSeen: null }, task: "Task 44", plan: { path: "", title: "" },
    configHash: createHash("sha256").update(configText).digest("hex"), policy: { mode: "", source: "" },
    stage: { name: STAGE, status: "active", runId: "wf_1", attempt: ATTEMPT, startedAt: null },
    stages: [], gates: {}, tests: {}, commits: [], retries: {}, spend: { agents: 0, tokens: 0 }, stop: null, needsHuman: null,
    ...ledger,
  });
  const repo = {
    dir, taskDir, ledgerPath,
    ledger: () => readLedger(ledgerPath),
    head: () => git(dir, "rev-parse", "HEAD"),
    message: () => git(dir, "log", "-1", "--format=%s"),
    committed: () => git(dir, "show", "--name-only", "--format=", "HEAD").split("\n").filter(Boolean).sort(),
    runs: () => (existsSync(join(dir, RUNS)) ? readFileSync(join(dir, RUNS), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []),
    write: (name, text) => writeFileSync(join(dir, name), text),
    outcomes: (next) => writeFileSync(join(dir, ".git", "outcomes.json"), JSON.stringify(next)),
  };
  if (rows !== null) writeTests(repo, rows);
  return repo;
}

// The unit: a main branch at the current commit, so a doubt pb records waits on the unit's questions at publish.
function onBranch(repo) {
  git(repo.dir, "branch", "main");
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ branch: "feature", base: "main", baseSha: repo.head() }));
}

// The tiny mutation a RED's return names for a test that passes at once: one hunk that turns the file's text into "broken".
const breaking = (text, file = "src.mjs") => ({ file, diff: `--- a/${file}\n+++ b/${file}\n@@ -1 +1 @@\n-${text}\n+broken\n` });

function writeArtifact(repo, key, content) {
  writeFileSync(join(repo.taskDir, "artifacts", `${key}.json`), JSON.stringify(content));
}

const writeTests = (repo, tests, key = TESTS_KEY) => writeArtifact(repo, key, { pb_key: key, ambiguity: "", commit_subject: "add placeholders", files_changed: [], tests });

// The coverage check's return, which code-tdd needs at its attempt to finish (Task 49).
const coverageKey = (attempt = ATTEMPT) => `${STAGE}.verify-test-coverage.-.r1.a${attempt}`;
const coverageDone = (repo, attempt = ATTEMPT) => writeArtifact(repo, coverageKey(attempt), { pb_key: coverageKey(attempt), ambiguity: "", status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 1, test_cases_total: 1, gaps: [] });

// A test an earlier cycle closed, in the same file as t1.
const CLOSED_T0 = { selector: { runner_id: "fake", test_file: "tests/a.mjs", test_function: "t0" }, red: { done: true }, green: { done: true } };

const fileReturn = (key, over) => ({ pb_key: key, ambiguity: "", commit_subject: "cover the crash", files_changed: [], ...over });

function pb(repo, ...args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], { cwd: repo.dir, encoding: "utf8", timeout: 30_000, env: gitEnv() });
  return { code: status, stdout, stderr };
}

const step = (repo, name, key) => pb(repo, "checkpoint", "--step", name, "--from", key);

function assertPasses(result) {
  assert.equal(result.code, 0, `succeeds, stderr: ${result.stderr}`);
  return pbJson(result.stdout);
}

function assertRefused(repo, seed, result, pattern, code = 1) {
  assert.equal(result.code, code, `exits ${code}: stdout ${result.stdout}, stderr ${result.stderr}`);
  assert.equal(result.stdout, "", "prints no result");
  assert.match(result.stderr, pattern);
  assert.doesNotMatch(result.stderr, /unexpected failure/, "it is not a crash");
  assert.equal(repo.head(), seed, "no commit was made");
}

// A failing test written and a failing run, ready for GREEN.
// Its file defines every test a fixture lists, so a stage finish finds each one HEAD holds (preconditions.mjs unbackedDone).
const REAL_TESTS = 'test("t1", () => {\n  expect(total([order])).toBe(1);\n});\n\ntest("t2", () => {\n  expect(total([order, order])).toBe(2);\n});\n';
function redDone(repo, key = redKey()) {
  repo.write("tests/a.mjs", REAL_TESTS);
  writeArtifact(repo, key, fileReturn(key, { commit_subject: "cover the crash", files_changed: ["tests/a.mjs"] }));
  return assertPasses(step(repo, "red", key));
}

function greenReady(repo, { outcomes = { "tests/a.mjs::t1": 0 }, over = {} } = {}) {
  redDone(repo);
  repo.outcomes(outcomes);
  repo.write("src.mjs", "fixed\n");
  writeArtifact(repo, greenKey(), fileReturn(greenKey(), { commit_subject: "stop the crash", files_changed: ["src.mjs"], ...over }));
}

describe("RED", IN_PARALLEL, () => {
  test("a failing test commits as test, with its evidence per test", () => {
    const repo = makeRepo();
    const seed = repo.head();

    const done = redDone(repo);

    assert.equal(done.committed, true);
    assert.equal(repo.message(), "test: cover the crash");
    assert.deepEqual(repo.committed(), ["tests/a.mjs"]);
    assert.deepEqual(repo.runs(), [["tests/a.mjs::t1"]], "exactly this test ran");
    const record = repo.ledger().tests.perTest.t1;
    assert.deepEqual(record.selector, { runner_id: "fake", test_file: "tests/a.mjs", test_function: "t1" });
    assert.deepEqual(
      { ...record.red, excerpt: undefined },
      { stage: STAGE, attempt: ATTEMPT, passed: true, done: true, exitCodes: [1], timedOut: false, excerpt: undefined, head: seed, sha: repo.head() },
    );
    assert.match(record.red.excerpt, /ran tests\/a\.mjs::t1/);
    assert.deepEqual(repo.ledger().commits, [repo.head()]);
  });

  // A placeholder is never an implemented test (shared-node/placeholder-test.mjs): pb reads the test's own lines, so a RED
  // that changed its file but left this test's placeholder body, or wrote an assertion that is always true, is refused
  // before anything runs, however the file changed since the placeholders step.
  for (const [what, body] of [["its placeholder body", 'throw new Error("not implemented");'], ["an assertion that is always true", "expect(true).toBe(true);"]]) {
    test(`a RED that leaves ${what} in its test is refused before it runs`, () => {
      const repo = makeRepo();
      const seed = repo.head();
      repo.write("tests/a.mjs", `it("t0", () => {\n  expect(read()).toBe(1);\n});\n\nit("t1", () => {\n  ${body}\n});\n`);
      writeArtifact(repo, redKey(), fileReturn(redKey(), { files_changed: ["tests/a.mjs"] }));

      assertRefused(repo, seed, step(repo, "red", redKey()), /test t1 fails for the wrong reason: it is still a placeholder in tests\/a\.mjs/);
      assert.deepEqual(repo.runs(), [], "nothing ran");
    });
  }

  // Final checks are pb's (live, a base-merge Mend, 2026-12-16): a test that runs the project's own suite from inside it
  // is refused before it runs, and so is one over its runner's max_test_seconds.
  test("a test that spawns the runner's own command with no selector is refused before it runs", () => {
    const repo = makeRepo();
    const seed = repo.head();
    repo.write("tests/a.mjs", 'test("t1", () => { spawnSync("node", ["fake.mjs", "-q"], { env: { INNER: "1" } }); });\n');
    writeArtifact(repo, redKey(), fileReturn(redKey(), { files_changed: ["tests/a.mjs"] }));

    assertRefused(repo, seed, step(repo, "red", redKey()), /runs `node fake\.mjs`.*final check pb runs itself/);
    assert.deepEqual(repo.runs(), [], "nothing ran");
  });

  // The limit weighs the test's own reported time, never the runner's process (live: a mod runner runs its whole suite to
  // report one test). The fake runner's process takes far longer than the 1ms limit; only what it reports for t1 counts.
  const timedRunner = (reported) => {
    const repo = makeRepo({ runnerConfig: { command: "node timed.mjs", max_test_seconds: 0.001 } });
    repo.write("timed.mjs", `console.log("✖ t1 (${reported})");\nawait import("./fake.mjs");\n`);
    repo.write("tests/a.mjs", "real test\n");
    writeArtifact(repo, redKey(), fileReturn(redKey(), { files_changed: ["tests/a.mjs"] }));
    return repo;
  };

  test("a failing test its runner reports over max_test_seconds is sent back to be a fast unit test", () => {
    const repo = timedRunner("12ms");
    const seed = repo.head();

    assertRefused(repo, seed, step(repo, "red", redKey()), /t1 took \d+s on its own, over the 0\.001s.*fast unit test/);
    assert.equal(repo.ledger().tests.perTest.t1.red.passed, false, "a heavy RED is no RED");
  });

  test("a failing test its runner reports within max_test_seconds is RED, however long the runner's process took", () => {
    const repo = timedRunner("0.5ms");

    assertPasses(step(repo, "red", redKey()));
    assert.equal(repo.ledger().tests.perTest.t1.red.passed, true);
  });

  test("a test that passes is judged on its own run, even though another test in its file fails", () => {
    const repo = makeRepo({ rows: [row("t1"), row("t2")], outcomes: { "tests/a.mjs::t1": { while: { "src.mjs": "seed\n" } }, "tests/a.mjs::t2": 1 } });
    repo.write("tests/a.mjs", "real test\n");
    writeArtifact(repo, redKey(), fileReturn(redKey(), { files_changed: ["tests/a.mjs"], mutation: breaking("seed") }));

    const result = step(repo, "red", redKey());

    assert.equal(assertPasses(result).outcome, "covered", "it fails under its mutation: proven");
    assert.deepEqual(repo.runs(), [["tests/a.mjs::t1"], ["tests/a.mjs::t1"]], "the selection named the test, not its file, in its run and in pb's proof");
    const { red, covered } = repo.ledger().tests.perTest.t1;
    assert.deepEqual([red.passed, red.exitCodes], [false, [0]], "its run is still evidence");
    assert.equal(covered.proof.file, "src.mjs");
  });

  for (const [name, code] of [["pytest's 5 for no tests", 5], ["pytest's 4 for a selection that names nothing", 4], ["pytest's 2 for a collection error", 2]]) {
    test(`${name} is not RED`, () => {
      const repo = makeRepo({ outcomes: { "tests/a.mjs::t1": code } });
      const seed = repo.head();
      writeArtifact(repo, redKey(), fileReturn(redKey()));

      assertRefused(repo, seed, step(repo, "red", redKey()), /not RED/);
    });
  }

  test("a test the human cut never runs at RED: pb refuses the step as its own bug, with no run and no stop", () => {
    const cut = [{ id: "t1", reason: "already covered", at: "2026-01-01T00:00:00.000Z", selector: { runner_id: "fake", test_file: "tests/a.mjs", test_function: "t1" } }];
    const repo = makeRepo({ outcomes: { "tests/a.mjs::t1": 0 }, ledger: { tests: { cut } } });
    const seed = repo.head();
    writeArtifact(repo, redKey(), fileReturn(redKey()));

    assertRefused(repo, seed, step(repo, "red", redKey()), /t1 was cut by the human.*pb bug/);
    assert.deepEqual(repo.runs(), [], "nothing ran");
    assert.equal(repo.ledger().stop, null, "no stop offers to cut it again");
  });

  test("a selection that matches nothing is not RED", () => {
    const repo = makeRepo({ outcomes: { "tests/a.mjs::other": 1 } });
    const seed = repo.head();
    writeArtifact(repo, redKey(), fileReturn(redKey()));

    assertRefused(repo, seed, step(repo, "red", redKey()), /not RED/);
  });

  test("a code the runner configures counts as RED, and the default code then does not", () => {
    const repo = makeRepo({ runnerConfig: { failure_exit_codes: [2] }, outcomes: { "tests/a.mjs::t1": 2 } });
    redDone(repo);
    assert.deepEqual(repo.ledger().tests.perTest.t1.red.exitCodes, [2]);

    const other = makeRepo({ runnerConfig: { failure_exit_codes: [2] }, outcomes: { "tests/a.mjs::t1": 1 } });
    writeArtifact(other, redKey(), fileReturn(redKey()));
    assertRefused(other, other.head(), step(other, "red", redKey()), /not RED/);
  });

  test("the commit type is test whatever the subject claims", () => {
    const repo = makeRepo();
    repo.write("tests/a.mjs", "real test\n");
    writeArtifact(repo, redKey(), fileReturn(redKey(), { commit_subject: "feat(core)!: cover the crash", files_changed: ["tests/a.mjs"] }));

    assertPasses(step(repo, "red", redKey()));

    assert.equal(repo.message(), "test: cover the crash");
  });

  test("a change outside the test directory is refused before any test runs", () => {
    const repo = makeRepo();
    const seed = repo.head();
    repo.write("src.mjs", "sneaked in\n");
    writeArtifact(repo, redKey(), fileReturn(redKey(), { files_changed: ["src.mjs"] }));

    assertRefused(repo, seed, step(repo, "red", redKey()), /src\.mjs.*test_directory/);
    assert.deepEqual(repo.runs(), []);
  });

  // RED can never commit a file outside the test directory, so its retry would stumble on it again: pb puts it away
  // (kept under a rollback ref) and leaves the test file RED is writing as it is.
  test("a refused RED's files outside the test directory are put away under a rollback ref, and its test file stays", () => {
    const repo = makeRepo();
    const seed = repo.head();
    repo.write("src.mjs", "sneaked in\n");
    repo.write("tests/a.mjs", "real test\n");
    writeArtifact(repo, redKey(), fileReturn(redKey(), { files_changed: ["src.mjs", "tests/a.mjs"] }));

    const result = step(repo, "red", redKey());

    assertRefused(repo, seed, result, /src\.mjs.*test_directory/);
    assert.equal(git(repo.dir, "status", "--porcelain", "--", ".", ":!.pairingbuddy"), "M tests/a.mjs", "only the test file RED is writing is left");
    const refs = git(repo.dir, "for-each-ref", "--format=%(refname)", "refs/pairingbuddy/feature/rollback/code-tdd/").split("\n").filter(Boolean);
    assert.equal(refs.length, 1);
    assert.equal(git(repo.dir, "show", `${refs[0]}:src.mjs`), "sneaked in");
    assert.match(result.stderr, /kept at refs\/pairingbuddy\/feature\/rollback\/code-tdd\/1/);
  });

  test("a changed test file the return left out is refused, so the commit cannot miss the test", () => {
    const repo = makeRepo();
    const seed = repo.head();
    repo.write("tests/a.mjs", "real test\n");
    writeArtifact(repo, redKey(), fileReturn(redKey()));

    assertRefused(repo, seed, step(repo, "red", redKey()), /tests\/a\.mjs.*not listed|not listed.*tests\/a\.mjs/s);
  });

  test("a repeat of a RED key that committed has nothing left to change, and passes with no commit", () => {
    const repo = makeRepo();
    repo.write("tests/a.mjs", "real test\n");
    writeArtifact(repo, redKey(), fileReturn(redKey(), { files_changed: ["tests/a.mjs"] }));
    assertPasses(step(repo, "red", redKey()));
    const head = repo.head();

    const again = assertPasses(step(repo, "red", redKey()));

    assert.equal(again.committed, false);
    assert.equal(repo.head(), head);
  });

  test("a test whose GREEN is done cannot go back to RED", () => {
    const repo = makeRepo();
    greenReady(repo);
    assertPasses(step(repo, "green", greenKey()));
    const seed = repo.head();
    writeArtifact(repo, redKey("t1", 2), fileReturn(redKey("t1", 2)));

    assertRefused(repo, seed, step(repo, "red", redKey("t1", 2)), /t1 is finished/);
  });

  test("a RED that breaks a test an earlier cycle closed is refused, naming that test, and nothing is committed", () => {
    const repo = makeRepo({ rows: [row("t0"), row("t1")], outcomes: { "tests/a.mjs::t0": 1, "tests/a.mjs::t1": 1 }, ledger: { tests: { perTest: { t0: CLOSED_T0 } } } });
    const seed = repo.head();
    repo.write("tests/a.mjs", "real test, and a shared fixture changed\n");
    writeArtifact(repo, redKey(), fileReturn(redKey(), { files_changed: ["tests/a.mjs"] }));

    assertRefused(repo, seed, step(repo, "red", redKey()), /test t1's RED broke an earlier test of this task[\s\S]*test t0 \(t0 in tests\/a\.mjs\) failed with exit code 1/);
    assert.notEqual(repo.ledger().tests.perTest.t1?.red?.done, true, "RED stays open");
  });
});

// The RED principle, one table: a test for the behaviour exists and fails for the right reason, whoever wrote it and
// whenever; one that passes at once is the proof's to decide; only a failure for the wrong reason is refused.
describe("the RED principle", IN_PARALLEL, () => {
  // A shared test of the repo's, committed before the task as any test is: not by a placeholders step.
  const shared = (repo) => {
    repo.write("tests/a.mjs", 'test("t1", () => { runContract(newRepository()); });\n');
    git(repo.dir, "commit", "-q", "-am", "a shared contract suite");
  };
  // src.mjs holds "seed\n": a test that passes at once with TESTS_SRC passes only while it does.
  const TESTS_SRC = { while: { "src.mjs": "seed\n" } };
  const cases = [
    { name: "(a) a new test that fails for the right reason: RED", rows: [row()], outcomes: { "tests/a.mjs::t1": 1 }, write: true, expect: { red: true, committed: true } },
    { name: "(b) a shared test that already fails for the right reason: RED, with no edit", rows: [row()], outcomes: { "tests/a.mjs::t1": 1 }, setup: shared, expect: { red: true, committed: false } },
    { name: "(b) an older test the task names (existing) that already fails for the right reason: RED, with no edit", rows: [row("t1", { existing: true })], outcomes: { "tests/a.mjs::t1": 1 }, setup: shared, expect: { red: true, committed: false } },
    { name: "(c) it passes at once and fails under its mutation: proven", rows: [row()], outcomes: { "tests/a.mjs::t1": TESTS_SRC }, mutation: breaking("seed"), write: true, expect: { covered: "proof" } },
    { name: "(c) an older test the task names that passes at once and fails under its mutation: proven, with no edit", rows: [row("t1", { existing: true })], outcomes: { "tests/a.mjs::t1": TESTS_SRC }, setup: shared, mutation: breaking("seed"), expect: { covered: "proof" } },
    { name: "(d) it passes at once and still passes under its mutation: back to RED, it does not check the code", rows: [row()], outcomes: { "tests/a.mjs::t1": 0 }, mutation: breaking("seed"), write: true, expect: { refused: /still passes with src\.mjs changed as your mutation says: it does not check the code it claims to/ } },
    { name: "(d) it passes at once and names no mutation: back to RED, asked for one", rows: [row()], outcomes: { "tests/a.mjs::t1": TESTS_SRC }, write: true, expect: { refused: /names no mutation[\s\S]*one small hunk of a production file/ } },
    { name: "(d) its mutation does not apply: back to RED, asked for one", rows: [row()], outcomes: { "tests/a.mjs::t1": TESTS_SRC }, mutation: breaking("no such line"), write: true, expect: { refused: /does not apply to src\.mjs: the file does not hold its old lines/ } },
    { name: "(d) its mutation touches a test file: rejected, back to RED", rows: [row()], outcomes: { "tests/a.mjs::t1": TESTS_SRC }, mutation: breaking("real test", "tests/a.mjs"), write: true, expect: { refused: /tests\/a\.mjs is not a production file/ } },
    { name: "(e) it fails for the wrong reason: refused, with the reason", rows: [row()], outcomes: { "tests/a.mjs::t1": "broken" }, write: true, expect: { refused: /fails for the wrong reason[\s\S]*SyntaxError/ } },
  ];
  for (const { name, rows, outcomes, setup, mutation, write, expect } of cases) {
    test(name, () => {
      const repo = makeRepo({ rows, outcomes });
      setup?.(repo);
      if (write) repo.write("tests/a.mjs", "real test\n");
      writeArtifact(repo, redKey(), fileReturn(redKey(), { files_changed: write ? ["tests/a.mjs"] : [], ...(mutation === undefined ? {} : { mutation }) }));
      const seed = repo.head();
      const testBytes = readFileSync(join(repo.dir, "tests", "a.mjs"));

      const result = step(repo, "red", redKey());

      assert.equal(readFileSync(join(repo.dir, "src.mjs"), "utf8"), "seed\n", "the code is back, byte for byte");
      assert.deepEqual(readFileSync(join(repo.dir, "tests", "a.mjs")), testBytes, "the test file is untouched");
      if (expect.refused) {
        assertRefused(repo, seed, result, expect.refused);
        assert.notEqual(repo.ledger().tests.perTest?.t1?.red?.done, true, "RED stays open");
        return;
      }
      const done = assertPasses(result);
      const entry = repo.ledger().tests.perTest.t1;
      if (expect.covered) {
        assert.equal(done.outcome, "covered");
        assert.ok(entry.covered[expect.covered], `covered with ${expect.covered}: ${JSON.stringify(entry.covered)}`);
        return;
      }
      assert.equal(entry.red.done, true);
      assert.equal(entry.red.passed, true);
      assert.equal(done.committed, expect.committed);
    });
  }
});

// A pass at once pb could not prove goes back to RED once; after that it is taken with a doubt for publish (pb never blocks).
describe("a pass at once pb could not prove: back to RED once, then a doubt", IN_PARALLEL, () => {
  const cases = [
    { name: "the mutation does not break it", outcome: 0, mutation: breaking("seed"), doubt: /test t1 passes at once and still passes with src\.mjs changed by its mutation: it may not check the code it claims to/ },
    { name: "no mutation given", outcome: { while: { "src.mjs": "seed\n" } }, mutation: undefined, doubt: /test t1 passes at once, and pb could not see it fail: its return names no mutation/ },
  ];
  for (const { name, outcome, mutation, doubt } of cases) {
    test(name, () => {
      const repo = makeRepo({ outcomes: { "tests/a.mjs::t1": outcome } });
      onBranch(repo);
      const seed = repo.head();
      repo.write("tests/a.mjs", "real test\n");
      writeArtifact(repo, redKey(), fileReturn(redKey(), { files_changed: ["tests/a.mjs"], ...(mutation === undefined ? {} : { mutation }) }));

      assertRefused(repo, seed, step(repo, "red", redKey()), /passes at once/);
      const done = assertPasses(step(repo, "red", redKey()));

      assert.equal(done.outcome, "covered");
      const { covered } = repo.ledger().tests.perTest.t1;
      assert.equal(covered.proof, undefined);
      assert.match(covered.doubt, doubt);
      const unit = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8"));
      assert.deepEqual(unit.questions.map(({ gate, ambiguity }) => [gate, ambiguity]), [["G:publish", covered.doubt]]);
      assert.equal(repo.ledger().stop, null);
      assert.equal(readFileSync(join(repo.dir, "src.mjs"), "utf8"), "seed\n", "the code is back, byte for byte");
    });
  }
});

describe("GREEN", IN_PARALLEL, () => {
  for (const [taskType, type] of [["bug_fix", "fix"], ["new_feature", "feat"]]) {
    test(`exit 0 on the selected test commits as ${type} for ${taskType}`, () => {
      const repo = makeRepo({ taskType });
      greenReady(repo, { over: { commit_subject: "test: stop the crash" } });

      assertPasses(step(repo, "green", greenKey()));

      assert.equal(repo.message(), `${type}: stop the crash`);
      assert.deepEqual(repo.committed(), ["src.mjs"]);
      const { green } = repo.ledger().tests.perTest.t1;
      assert.deepEqual([green.passed, green.done, green.exitCodes, green.sha], [true, true, [0], repo.head()]);
    });
  }

  test("a test that still fails is refused, and nothing is committed", () => {
    const repo = makeRepo();
    greenReady(repo, { outcomes: { "tests/a.mjs::t1": 1 } });
    const seed = repo.head();

    assertRefused(repo, seed, step(repo, "green", greenKey()), /not GREEN/);
    assert.deepEqual([repo.ledger().tests.perTest.t1.green.done, repo.ledger().tests.perTest.t1.green.exitCodes], [false, [1]]);
  });

  test("a first GREEN that changes its own test file without a word is refused as its own mistake, and RED stays done", () => {
    const repo = makeRepo();
    greenReady(repo, { over: { files_changed: ["src.mjs", "tests/a.mjs"] } });
    repo.write("tests/a.mjs", "real test, weakened\n");
    const seed = repo.head();

    const result = step(repo, "green", greenKey());

    assertRefused(repo, seed, result, /tests\/a\.mjs changed: GREEN changes the code and leaves the test as RED committed it/);
    assert.doesNotMatch(result.stderr, /send the test back to RED/);
    assert.equal(repo.ledger().tests.perTest.t1.red.done, true);
  });

  // Left in the tree, that edit would refuse every later GREEN whatever its code: only the test file is put away, and
  // GREEN's code stays for its retry to build on.
  test("a first GREEN refused for its own test file has that file put back as RED committed it, and keeps its code", () => {
    const repo = makeRepo();
    greenReady(repo, { over: { files_changed: ["src.mjs", "tests/a.mjs"] } });
    repo.write("tests/a.mjs", "real test, weakened\n");

    const result = step(repo, "green", greenKey());

    assert.equal(result.code, 1);
    assert.equal(git(repo.dir, "status", "--porcelain", "--", ".", ":!.pairingbuddy"), "M src.mjs", "GREEN's code stays, its test file edit does not");
    assert.equal(readFileSync(join(repo.dir, "tests", "a.mjs"), "utf8"), REAL_TESTS);
    assert.match(result.stderr, /kept at refs\/pairingbuddy\/feature\/rollback\/code-tdd\/1/);
  });

  test("a second GREEN that fails another way is refused as usual, and RED stays done", () => {
    const repo = makeRepo();
    greenReady(repo, { outcomes: { "tests/a.mjs::t1": 1 } });
    const seed = repo.head();
    step(repo, "green", greenKey());
    repo.outcomes({ "tests/a.mjs::t1": 2 });
    writeArtifact(repo, greenKey("t1", 2), fileReturn(greenKey("t1", 2), { commit_subject: "stop the crash", files_changed: ["src.mjs"] }));

    const second = step(repo, "green", greenKey("t1", 2));

    assertRefused(repo, seed, second, /not GREEN: exit 2/);
    assert.doesNotMatch(second.stderr, /send the test back to RED/);
    assert.equal(repo.ledger().tests.perTest.t1.red.done, true);
  });

  test("a GREEN that breaks a test an earlier cycle closed is refused, naming that test, and nothing is committed", () => {
    const closed = { selector: { runner_id: "fake", test_file: "tests/a.mjs", test_function: "t0" }, red: { done: true }, green: { done: true } };
    const repo = makeRepo({ rows: [row("t0"), row("t1")], outcomes: { "tests/a.mjs::t0": 0, "tests/a.mjs::t1": 1 }, ledger: { tests: { perTest: { t0: closed } } } });
    greenReady(repo, { outcomes: { "tests/a.mjs::t0": 1, "tests/a.mjs::t1": 0 } });
    const seed = repo.head();

    assertRefused(repo, seed, step(repo, "green", greenKey()), /test t0 \(t0 in tests\/a\.mjs\) failed with exit code 1/);
    assert.equal(repo.ledger().tests.perTest.t1.green?.done, false, "GREEN is not done");
  });

  test("a GREEN that keeps the earlier closed tests passing commits, having run them", () => {
    const closed = { selector: { runner_id: "fake", test_file: "tests/a.mjs", test_function: "t0" }, red: { done: true }, green: { done: true } };
    const repo = makeRepo({ rows: [row("t0"), row("t1")], outcomes: { "tests/a.mjs::t0": 0, "tests/a.mjs::t1": 1 }, ledger: { tests: { perTest: { t0: closed } } } });
    greenReady(repo, { outcomes: { "tests/a.mjs::t0": 0, "tests/a.mjs::t1": 0 } });

    assertPasses(step(repo, "green", greenKey()));

    assert.ok(repo.runs().some((argv) => argv[0] === "tests/a.mjs::t0"), `the earlier test ran: ${JSON.stringify(repo.runs())}`);
  });

  // Rule 2: a test is green when its whole file passes at HEAD. A test the file held before the task (no row names it)
  // that this GREEN broke fails the check, once no open row of the task is left in the file.
  test("a GREEN that breaks a test no row names, in a file of the task with no open row, is refused naming the file", () => {
    const closed = { selector: { runner_id: "fake", test_file: "tests/a.mjs", test_function: "t0" }, red: { done: true }, green: { done: true } };
    const repo = makeRepo({ rows: [row("t0"), row("t1")], outcomes: { "tests/a.mjs::t0": 0, "tests/a.mjs::t1": 1, "tests/a.mjs::orders": 0 }, ledger: { tests: { perTest: { t0: closed } } } });
    greenReady(repo, { outcomes: { "tests/a.mjs::t0": 0, "tests/a.mjs::t1": 0, "tests/a.mjs::orders": 1 } });
    const seed = repo.head();

    assertRefused(repo, seed, step(repo, "green", greenKey()), /broke an earlier test of this task[\s\S]*tests\/a\.mjs/);
    assert.ok(repo.runs().some((argv) => argv.length === 1 && argv[0] === "tests/a.mjs"), `the file ran whole: ${JSON.stringify(repo.runs())}`);
  });

  test("only the selected test decides: another failing test in the file does not hold it back", () => {
    const repo = makeRepo({ rows: [row("t1"), row("t2")], outcomes: { "tests/a.mjs::t1": 1, "tests/a.mjs::t2": 1 } });
    greenReady(repo, { outcomes: { "tests/a.mjs::t1": 0, "tests/a.mjs::t2": 1 } });

    assertPasses(step(repo, "green", greenKey()));

    // The full suite after the task's first GREEN ("tests") follows the step's own run; t2 is the task's own, not outside.
    assert.deepEqual(repo.runs().filter(([first]) => first !== "tests").at(-1), ["tests/a.mjs::t1"]);
  });

  test("a timeout is neither RED nor GREEN", () => {
    const repo = makeRepo({ runnerConfig: { timeout_seconds: 0.2, command: "node hang.mjs" }, outcomes: {} });
    repo.write("hang.mjs", "setInterval(() => {}, 1000);\n");
    const seed = repo.head();
    writeArtifact(repo, redKey(), fileReturn(redKey()));

    assertRefused(repo, seed, step(repo, "red", redKey()), /not RED/);
    assert.equal(repo.ledger().tests.perTest.t1.red.timedOut, true);
  });

  test("GREEN before a RED is refused, with no test run", () => {
    const repo = makeRepo();
    const seed = repo.head();
    writeArtifact(repo, greenKey(), fileReturn(greenKey()));

    assertRefused(repo, seed, step(repo, "green", greenKey()), /no RED/);
    assert.deepEqual(repo.runs(), []);
  });

  test("a change to the test itself is refused, listed or not", () => {
    const listed = makeRepo();
    greenReady(listed, { over: { files_changed: ["src.mjs", "tests/a.mjs"] } });
    listed.write("tests/a.mjs", "weakened\n");
    assertRefused(listed, listed.head(), step(listed, "green", greenKey()), /tests\/a\.mjs/);

    const unlisted = makeRepo();
    greenReady(unlisted);
    unlisted.write("tests/a.mjs", "weakened\n");
    assertRefused(unlisted, unlisted.head(), step(unlisted, "green", greenKey()), /tests\/a\.mjs/);
  });

  for (const [taskType, name] of [["config_change", "a task type with no GREEN"], [null, "no task type"]]) {
    test(`${name} is refused`, () => {
      const repo = makeRepo({ taskType });
      greenReady(repo);

      assertRefused(repo, repo.head(), step(repo, "green", greenKey()), /commit type/);
    });
  }
});

describe("selectors come from the artifact alone", IN_PARALLEL, () => {
  const near = [
    ["a positional selector", ["checkpoint", "--step", "red", "--from", redKey(), "tests/a.mjs::other"]],
    ["a selector flag", ["checkpoint", "--step", "red", "--from", redKey(), "--select", "tests/a.mjs::other"]],
    ["a selector before the step", ["checkpoint", "tests/a.mjs::other", "--step", "red", "--from", redKey()]],
    ["a selector on pb test", ["test", "tests/a.mjs::other"]],
  ];
  for (const [name, args] of near) {
    test(`${name} is a usage error, and runs nothing`, () => {
      const repo = makeRepo();
      writeArtifact(repo, redKey(), fileReturn(redKey()));

      assertRefused(repo, repo.head(), pb(repo, ...args), /usage/, 2);
      assert.deepEqual(repo.runs(), []);
    });
  }

  test("a key naming a test the artifact does not hold is refused", () => {
    const repo = makeRepo();
    writeArtifact(repo, redKey("t9"), fileReturn(redKey("t9")));

    assertRefused(repo, repo.head(), step(repo, "red", redKey("t9")), /t9.*tests artifact/);
    assert.deepEqual(repo.runs(), []);
  });

  test("a selector in the agent's own return is ignored", () => {
    const repo = makeRepo();
    repo.write("tests/a.mjs", "real test\n");
    writeArtifact(repo, redKey(), fileReturn(redKey(), { files_changed: ["tests/a.mjs"], test_file: "tests/other.mjs", test_function: "other", selector: "tests/other.mjs::other", tests: [row("t1", { test_function: "other" })] }));

    assertPasses(step(repo, "red", redKey()));

    assert.deepEqual(repo.runs(), [["tests/a.mjs::t1"]]);
  });

  test("a tests artifact from another attempt is no selection", () => {
    const repo = makeRepo({ rows: null });
    writeTests(repo, [row()], `${STAGE}.create-test-placeholders.-.r1.a1`);
    writeArtifact(repo, redKey(), fileReturn(redKey()));

    assertRefused(repo, repo.head(), step(repo, "red", redKey()), /no tests artifact/);
  });

  test("a file filed under the tests key that names another key is no selection", () => {
    const repo = makeRepo({ rows: null });
    writeArtifact(repo, TESTS_KEY, { pb_key: "code-tdd.create-test-placeholders.-.r1.a9", tests: [row()] });
    writeArtifact(repo, redKey(), fileReturn(redKey()));

    assertRefused(repo, repo.head(), step(repo, "red", redKey()), /pb_key/);
  });

  test("a key from another role is refused", () => {
    const repo = makeRepo();
    const key = `${STAGE}.implement-code.t1.r1.a${ATTEMPT}`;
    writeArtifact(repo, key, fileReturn(key));

    assertRefused(repo, repo.head(), step(repo, "red", key), /takes role implement-tests/);
  });

  test("a step that needs a test refuses a key with no item", () => {
    const repo = makeRepo();
    const key = `${STAGE}.implement-tests.-.r1.a${ATTEMPT}`;
    writeArtifact(repo, key, fileReturn(key));

    assertRefused(repo, repo.head(), step(repo, "red", key), /names no test/);
  });

  for (const [name, over, pattern] of [
    ["a file::name test_function", { test_function: "tests/b.mjs::other" }, /test_function/],
    ["a flag for a test_function", { test_function: "--co" }, /test_function/],
    ["an args file for a test_function", { test_function: "@evil" }, /test_function/],
    ["no test_function", { test_function: "" }, /test_function/],
    ["a selector inside test_file", { test_file: "tests/a.mjs::other" }, /test_file/],
  ]) {
    test(`${name} in the artifact is refused`, () => {
      const repo = makeRepo({ rows: [row("t1", over)] });
      writeArtifact(repo, redKey(), fileReturn(redKey()));

      assertRefused(repo, repo.head(), step(repo, "red", redKey()), pattern);
      assert.deepEqual(repo.runs(), []);
    });
  }
});

describe("class-nested tests", IN_PARALLEL, () => {
  for (const name of ["TestLogin::test_valid", "TestOuter::TestInner::test_valid"]) {
    test(`${name} reaches the runner as one selector`, () => {
      const repo = makeRepo({ rows: [row("t1", { test_function: name })], outcomes: { [`tests/a.mjs::${name}`]: 1 } });

      redDone(repo);

      assert.deepEqual(repo.runs(), [[`tests/a.mjs::${name}`]]);
    });
  }

  for (const name of ["::test_valid", "TestLogin::", "Test Login::test_valid", "TestLogin:::test_valid", "TestLogin::test valid", "tests/a.py::TestLogin::test_valid", "a.b::test_valid", "TestLogin::-x"]) {
    test(`${JSON.stringify(name)} is more than a class path, so it stays refused`, () => {
      const repo = makeRepo({ rows: [row("t1", { test_function: name })] });
      writeArtifact(repo, redKey(), fileReturn(redKey()));

      assertRefused(repo, repo.head(), step(repo, "red", redKey()), /test_function/);
      assert.deepEqual(repo.runs(), []);
    });
  }
});

describe("the selector template", IN_PARALLEL, () => {
  test("a runner with no template cannot attribute a test, so RED refuses", () => {
    const repo = makeRepo({ runnerConfig: { selector_template: undefined } });
    writeArtifact(repo, redKey(), fileReturn(redKey()));

    assertRefused(repo, repo.head(), step(repo, "red", redKey()), /selector_template/);
    assert.deepEqual(repo.runs(), []);
  });

  test("the template may use several words, each filled with no shell", () => {
    const repo = makeRepo({ runnerConfig: { selector_template: ["{test_file}", "--name=^{test_function}$"] }, outcomes: { "tests/a.mjs": 1 }, rows: [row("t1", { test_function: "a $(whoami) `b` {test_file}" })] });

    redDone(repo);

    assert.deepEqual(repo.runs(), [["tests/a.mjs", "--name=^a $(whoami) `b` {test_file}$"]]);
  });

  test("run_args still come after the selection", () => {
    const repo = makeRepo({ runnerConfig: { run_args: ["-v"] } });

    redDone(repo);

    assert.deepEqual(repo.runs(), [["tests/a.mjs::t1", "-v"]]);
  });

  for (const [name, template] of [
    ["a template that is not a list", "{test_file}::{test_function}"],
    ["an empty template", []],
    ["a template that does not name the test", ["{test_file}"]],
    ["an unknown field", ["{test_file}::{test_name}"]],
    ["a word that is not text", [1]],
  ]) {
    test(`${name} is refused for every test run`, () => {
      const repo = makeRepo({ runnerConfig: { selector_template: template } });

      assertRefused(repo, repo.head(), pb(repo, "test", "--full"), /selector_template/);
    });
  }

  test("pb test runs each test on its own too, and says what the record covers", () => {
    const repo = makeRepo({ rows: [row("t1"), row("t2")], outcomes: { "tests/a.mjs::t1": 1 } });

    const { tests, attribution, runs } = assertPasses(pb(repo, "test"));

    assert.deepEqual(tests, ["t1", "t2"]);
    assert.equal(attribution, "test");
    assert.deepEqual(runs[0].argv.slice(2), ["tests/a.mjs::t1", "tests/a.mjs::t2"]);
  });

  test("with no template, pb test says its record is per file", () => {
    const repo = makeRepo({ runnerConfig: { selector_template: undefined }, outcomes: { "tests/a.mjs::t1": 1 } });

    const { attribution, runs } = assertPasses(pb(repo, "test"));

    assert.equal(attribution, "file");
    assert.deepEqual(runs[0].argv.slice(2), ["tests/a.mjs"]);
  });
});

describe("the placeholders step", IN_PARALLEL, () => {
  const placeholders = (repo, over) => writeArtifact(repo, TESTS_KEY, { pb_key: TESTS_KEY, ambiguity: "", commit_subject: "feat: add placeholders", files_changed: ["tests/a.mjs"], tests: [row()], ...over });

  test("commits one test commit and runs no test", () => {
    const repo = makeRepo();
    repo.write("tests/a.mjs", "placeholder two\n");
    placeholders(repo);

    const done = assertPasses(step(repo, "placeholders", TESTS_KEY));

    assert.equal(done.committed, true);
    assert.equal(repo.message(), "test: add placeholders");
    assert.deepEqual(repo.runs(), []);
  });

  test("with nothing changed it makes no commit, and counts as done", () => {
    const repo = makeRepo();
    const seed = repo.head();
    placeholders(repo);

    assert.equal(assertPasses(step(repo, "placeholders", TESTS_KEY)).committed, false);
    assert.equal(repo.head(), seed);
  });

  // Live (2026-12-18): handed 9 edge gaps, the step said each "is already tested", wrote none, and the task never ended.
  test("handed an edge gap, it is refused until its test list has a test case for the gap", () => {
    const handed = { id: "edge-1", text: "the footer", from: { step: "fix" }, handed: { stage: STAGE, attempt: ATTEMPT, times: 1 } };
    const repo = makeRepo({ ledger: { tests: { edgeGaps: [handed] } } });
    repo.write("tests/a.mjs", "placeholder two\n");
    placeholders(repo);

    assertRefused(repo, repo.head(), step(repo, "placeholders", TESTS_KEY), /no test case for edge-1 \(the footer\)[\s\S]*already_covered/);

    placeholders(repo, { tests: [row(), row("t2", { test_case_id: "edge-1", scenario_id: "edge-1" })] });
    assert.equal(assertPasses(step(repo, "placeholders", TESTS_KEY)).committed, true);
  });

  test("a change outside the test directory is refused", () => {
    const repo = makeRepo();
    repo.write("src.mjs", "sneaked in\n");
    placeholders(repo, { files_changed: ["src.mjs"] });

    assertRefused(repo, repo.head(), step(repo, "placeholders", TESTS_KEY), /src\.mjs.*test_directory/);
  });

  test("a runner with no selector template stops the run before any test is written", () => {
    const repo = makeRepo({ runnerConfig: { selector_template: undefined } });
    placeholders(repo);

    assertRefused(repo, repo.head(), step(repo, "placeholders", TESTS_KEY), /selector_template/);
    assert.match(repo.ledger().stop.reason, /selector_template/);
  });

  for (const [name, tests, pattern] of [
    ["a repeated test_id", [row("t1"), row("t1", { test_function: "t2" })], /t1.*twice/],
    ["a runner that is not configured", [row("t1", { runner_id: "other" })], /runner other/],
    ["a test_id no key can hold", [row("T 1")], /test_id/],
    ["no tests", [], /selects no tests/],
  ]) {
    test(`${name} is refused`, () => {
      const repo = makeRepo();
      placeholders(repo, { tests });

      assertRefused(repo, repo.head(), step(repo, "placeholders", TESTS_KEY), pattern);
    });
  }

  // A finished test stands on its own records (perTest), whatever a re-run's list says of it: a list that drops or renames
  // its row is taken, and the placeholders step puts its body back (putBackFinishedTests). Only the human cuts a test.
  test("a list that drops or changes a row with evidence is taken on a re-run", () => {
    for (const tests of [[row("t2")], [row("t1", { test_function: "renamed" })], [row("t1", { test_file: "tests/b.mjs" })]]) {
      const repo = makeRepo({ ledger: { tests: { perTest: { t1: { selector: { runner_id: "fake", test_file: "tests/a.mjs", test_function: "t1" }, red: { done: true } } } } } });
      placeholders(repo, { tests });

      assertPasses(step(repo, "placeholders", TESTS_KEY));
    }
  });

  test("a row whose only run failed can still be corrected on a re-run", () => {
    const repo = makeRepo({ ledger: { tests: { perTest: { t1: { selector: { runner_id: "fake", test_file: "tests/a.mjs", test_function: "typo" }, red: { done: false } } } } } });
    placeholders(repo);

    assertPasses(step(repo, "placeholders", TESTS_KEY));
  });

  const seedWith = (repo, text) => {
    repo.write("tests/a.mjs", text);
    git(repo.dir, "commit", "-q", "-am", "an existing test");
  };

  // Who wrote a test and when does not matter: a row may name a test already in its file (a shared or parameterised
  // suite), and its RED decides by its run.
  test("a row whose test_function is already in its test_file is taken", () => {
    const repo = makeRepo();
    seedWith(repo, "def t_old():\n    pass\n");
    repo.write("tests/a.mjs", "def t_old():\n    pass\n\ndef t1():\n    pass\n");
    placeholders(repo, { tests: [row("t1"), row("t2", { test_function: "t_old" })] });

    assertPasses(step(repo, "placeholders", TESTS_KEY));
  });

  // The runners select a test by its exact name: a row that only differs from the file's name in letter case selects
  // nothing, and coverage then reports the test as missing.
  test("a row whose test_function differs from the file's name only in letter case is refused, naming the file's spelling", () => {
    const repo = makeRepo();
    repo.write("tests/a.mjs", 'test("fixture-no-dropRecordedWorktree", () => {})\n');
    placeholders(repo, { tests: [row("fixture-no-droprecordedworktree")] });

    assertRefused(repo, repo.head(), step(repo, "placeholders", TESTS_KEY), /fixture-no-droprecordedworktree.*tests\/a\.mjs.*fixture-no-dropRecordedWorktree/s);
    assert.equal(repo.ledger().stop, null, "a new placeholders agent can fix it");
  });

  test("a re-run judges its rows at the commit before the first placeholders", () => {
    const repo = makeRepo();
    repo.write("tests/a.mjs", "placeholder t1\n");
    placeholders(repo);
    assertPasses(step(repo, "placeholders", TESTS_KEY));
    updateLedger(repo.ledgerPath, (ledger) => ({ ...ledger, stage: { ...ledger.stage, attempt: 3 } }));
    const key = `${STAGE}.create-test-placeholders.-.r1.a3`;
    writeArtifact(repo, key, { pb_key: key, ambiguity: "", commit_subject: "add placeholders", files_changed: [], tests: [row()] });

    assert.equal(assertPasses(step(repo, "placeholders", key)).committed, false);
  });

  const cutOf = (id) => ({ id, reason: "already covered", at: "2026-01-01T00:00:00.000Z", selector: { runner_id: "fake", test_file: "tests/a.mjs", test_function: id } });

  test("a test the human cut, still in its file, is refused, naming the test and the file", () => {
    const repo = makeRepo({ ledger: { tests: { cut: [cutOf("t_cut")] } } });
    repo.write("tests/a.mjs", "def t1():\n    pass\n\ndef t_cut():\n    raise NotImplementedError\n");
    placeholders(repo);

    assertRefused(repo, repo.head(), step(repo, "placeholders", TESTS_KEY), /t_cut.*still in tests\/a\.mjs.*Remove/s);
    assert.equal(repo.ledger().stop, null, "a new placeholders agent can remove it");
  });

  test("a test id that names a method every object has starts with no evidence", () => {
    const repo = makeRepo({ rows: [row("constructor")], outcomes: { "tests/a.mjs::constructor": 1 } });

    assert.equal(redDone(repo, redKey("constructor")).committed, true);
  });
});

describe("a re-run carries the evidence across attempts", IN_PARALLEL, () => {
  test("GREEN at the next attempt stands on RED from the last one", () => {
    const repo = makeRepo();
    redDone(repo);
    repo.outcomes({ "tests/a.mjs::t1": 0 });
    updateLedger(repo.ledgerPath, (ledger) => ({ ...ledger, stage: { ...ledger.stage, attempt: 3 } }));
    writeTests(repo, [row()], `${STAGE}.create-test-placeholders.-.r1.a3`);
    repo.write("src.mjs", "fixed\n");
    const key = greenKey("t1", 1, 3);
    writeArtifact(repo, key, fileReturn(key, { files_changed: ["src.mjs"] }));

    assertPasses(step(repo, "green", key));

    assert.equal(repo.ledger().tests.perTest.t1.green.attempt, 3);
  });

  test("a key from a finished attempt records nothing", () => {
    const repo = makeRepo();
    const seed = repo.head();
    writeArtifact(repo, redKey(), fileReturn(redKey()));
    updateLedger(repo.ledgerPath, (ledger) => ({ ...ledger, stage: { ...ledger.stage, attempt: 3 } }));

    assertRefused(repo, seed, step(repo, "red", redKey()), /attempt/);
    assert.equal(repo.ledger().tests.perTest, undefined);
  });
});

// A test that passes at RED because an earlier GREEN in this task made it pass is kept once pb proves it can fail: pb applies
// the tiny mutation RED's return names, runs the test, sees it fail, and puts the code back. Then it commits
// as test, records as covered with its exit-0 run, the earliest GREEN before it and the proof, and skips its GREEN.
describe("a test an earlier GREEN covered", IN_PARALLEL, () => {
  const TWO = [row("t1"), row("t2")];
  // t2 passes while src.mjs holds the code t1's GREEN wrote, and fails without it.
  const T2_TESTS_THE_FIX = { while: { "src.mjs": "fixed\n" } };

  // t1 through RED and GREEN, then t2 written and passing, ready for its RED.
  function coveredReady(repo, outcomes = { "tests/a.mjs::t1": 0, "tests/a.mjs::t2": T2_TESTS_THE_FIX }) {
    onBranch(repo);
    greenReady(repo, { outcomes });
    assertPasses(step(repo, "green", greenKey()));
    repo.write("tests/a.mjs", `${REAL_TESTS}// t2 pins zero percent\n`);
    writeArtifact(repo, redKey("t2"), fileReturn(redKey("t2"), { commit_subject: "pin zero percent", files_changed: ["tests/a.mjs"], mutation: breaking("fixed") }));
  }

  test("commits as test, records covered with its exit-0 run and the GREEN before it, and says so", () => {
    const repo = makeRepo({ rows: TWO });
    coveredReady(repo);
    const greenSha = repo.head();

    const done = assertPasses(step(repo, "red", redKey("t2")));

    assert.equal(done.committed, true);
    assert.equal(done.outcome, "covered");
    assert.deepEqual(done.after, { test_id: "t1", sha: greenSha });
    assert.equal(repo.message(), "test: pin zero percent");
    assert.deepEqual(repo.committed(), ["tests/a.mjs"]);
    const record = repo.ledger().tests.perTest.t2;
    assert.deepEqual(
      { ...record.covered, excerpt: undefined, proof: undefined },
      { stage: STAGE, attempt: ATTEMPT, done: true, exitCodes: [0], timedOut: false, excerpt: undefined, proof: undefined, head: greenSha, sha: repo.head(), after: { test_id: "t1", sha: greenSha } },
    );
    assert.match(record.covered.excerpt, /ran tests\/a\.mjs::t2/);
    const { proof } = record.covered;
    assert.deepEqual([proof.file, proof.diff, proof.exitCode], ["src.mjs", breaking("fixed").diff, 1], "pb applied the mutation, and t2 failed");
    assert.match(proof.excerpt, /FAILED tests\/a\.mjs::t2/);
    assert.equal(readFileSync(join(repo.dir, "src.mjs"), "utf8"), "fixed\n", "and the code is back");
    assert.equal(record.red.done, false, "it never failed, so it has no RED");
    assert.equal(record.green, undefined, "its GREEN is skipped");
    assert.ok(repo.ledger().commits.includes(repo.head()));
  });

  // Tests beside the code: the test directory is the source folder, so a test is known by its name or folder alone.
  test("proves the pass when the test directory is the code's own folder", () => {
    const repo = makeRepo({ rows: TWO, runnerConfig: { test_directory: "." } });
    coveredReady(repo);

    assertPasses(step(repo, "red", redKey("t2")));

    assert.equal(repo.ledger().tests.perTest.t2.covered.proof?.file, "src.mjs");
  });

  test("a covered RED that breaks a test an earlier cycle closed is refused, naming it, and is not covered", () => {
    const repo = makeRepo({ rows: TWO });
    coveredReady(repo);
    const seed = repo.head();
    repo.outcomes({ "tests/a.mjs::t1": 1, "tests/a.mjs::t2": T2_TESTS_THE_FIX });

    assertRefused(repo, seed, step(repo, "red", redKey("t2")), /test t2's RED broke an earlier test of this task[\s\S]*test t1 \(t1 in tests\/a\.mjs\) failed/);
    assert.notEqual(repo.ledger().tests.perTest.t2?.covered?.done, true, "not covered");
  });

  // A test of behaviour that was there before the branch is proven the same way: lib.mjs is no change of this branch.
  test("a gap test of code older than the branch that passes at once is proven by its mutation, and builds the gap", () => {
    const repo = makeRepo({ outcomes: { "tests/a.mjs::t1": { while: { "lib.mjs": "footer\n" } } } });
    repo.write("lib.mjs", "footer\n");
    git(repo.dir, "add", "lib.mjs");
    git(repo.dir, "commit", "-q", "-m", "feat: the footer, before the branch");
    onBranch(repo);
    updateLedger(repo.ledgerPath, (ledger) => ({ ...ledger, tests: { edgeGaps: [{ id: "c", text: "the footer", from: { step: "fix" } }] } }));
    repo.write("tests/a.mjs", "real test\n");
    writeArtifact(repo, redKey(), fileReturn(redKey(), { commit_subject: "cover the footer", files_changed: ["tests/a.mjs"], mutation: breaking("footer", "lib.mjs") }));

    const done = assertPasses(step(repo, "red", redKey()));

    assert.equal(done.outcome, "covered");
    const { proof } = repo.ledger().tests.perTest.t1.covered;
    assert.deepEqual([proof.file, proof.exitCode], ["lib.mjs", 1], "lib.mjs was mutated, and t1 failed");
    assert.equal(readFileSync(join(repo.dir, "lib.mjs"), "utf8"), "footer\n", "and it is back, byte for byte");
    assert.deepEqual(assertPasses(pb(repo, "status")).edgeGaps, [{ id: "c", text: "the footer", built: true }]);
  });

  // A doubt never blocks: the gap its test was written for still counts as built, and the human weighs it at publish.
  test("a pass whose mutation survives twice is taken with a doubt, and still builds what it was written for", () => {
    const repo = makeRepo({ rows: [row("t1"), row("t2", { test_case_id: "edge-1", scenario_id: "edge-1" })] });
    coveredReady(repo, { "tests/a.mjs::t1": 0, "tests/a.mjs::t2": 0 });
    updateLedger(repo.ledgerPath, (ledger) => ({ ...ledger, tests: { ...ledger.tests, edgeGaps: [{ id: "edge-1", text: "reads a stored widget with its parts", from: { step: "fix" } }] } }));

    assertRefused(repo, repo.head(), step(repo, "red", redKey("t2")), /does not check the code it claims to/);
    const done = assertPasses(step(repo, "red", redKey("t2")));

    assert.equal(done.outcome, "covered");
    const { covered } = repo.ledger().tests.perTest.t2;
    assert.deepEqual([covered.done, covered.proof], [true, undefined]);
    assert.match(covered.doubt, /test t2 passes at once and still passes with src\.mjs changed by its mutation/);
    assert.equal(readFileSync(join(repo.dir, "src.mjs"), "utf8"), "fixed\n", "the code is back");
    assert.equal(repo.ledger().stop, null);
    assert.equal(assertPasses(pb(repo, "status")).edgeGaps.every(({ built }) => built), true, "it builds what it was written for");
  });

  test("its GREEN is refused with no test run", () => {
    const repo = makeRepo({ rows: TWO });
    coveredReady(repo);
    assertPasses(step(repo, "red", redKey("t2")));
    const seed = repo.head();
    const runs = repo.runs().length;
    repo.write("src.mjs", "more\n");
    writeArtifact(repo, greenKey("t2"), fileReturn(greenKey("t2"), { files_changed: ["src.mjs"] }));

    assertRefused(repo, seed, step(repo, "green", greenKey("t2")), /t2 is covered/);
    assert.equal(repo.runs().length, runs);
  });

  test("pb tdd state lists it as covered, and not as RED", () => {
    const repo = makeRepo({ rows: TWO, ledger: { stages: [{ name: "code-scenarios", status: "done", attempt: 1 }] } });
    writeArtifact(repo, "code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1", { pb_key: "code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1", ambiguity: "", scenarios: [] });
    coveredReady(repo);
    assertPasses(step(repo, "red", redKey("t2")));

    const state = assertPasses(pb(repo, "tdd", "state"));

    assert.deepEqual([state.red, state.green, state.covered], [["t1"], ["t1"], ["t2"]]);
  });

  test("the stage finishes on it, and the report and pb status list it", () => {
    const repo = makeRepo({ rows: TWO, ledger: { stages: [{ name: "code-scenarios", status: "done", attempt: 1 }], gates: { "G:scenarios": { source: "auto" } } } });
    assertPasses(step(repo, "placeholders", TESTS_KEY));
    coveredReady(repo);
    const greenSha = repo.head();
    assertPasses(step(repo, "red", redKey("t2")));
    coverageDone(repo);

    assertPasses(pb(repo, "stage", "finish"));

    const { report } = assertPasses(pb(repo, "stage", "report"));
    assert.deepEqual(report.covered.map(({ test_id, exitCodes, after }) => ({ test_id, exitCodes, after })), [{ test_id: "t2", exitCodes: [0], after: { test_id: "t1", sha: greenSha } }]);
    assert.match(report.covered[0].excerpt, /ran tests\/a\.mjs::t2/);
    assert.deepEqual(report.redEvidence.map(({ test_id }) => test_id), ["t1"]);
    const status = assertPasses(pb(repo, "status"));
    assert.deepEqual(status.covered, [{ test_id: "t2", after: { test_id: "t1", sha: greenSha }, sha: repo.head() }]);
  });

  test("pb status lists none when no test was covered", () => {
    const repo = makeRepo();

    assert.deepEqual(assertPasses(pb(repo, "status")).covered, []);
  });
});

describe("pb tdd state", IN_PARALLEL, () => {
  const SCENARIOS_KEY = (attempt) => `code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a${attempt}`;
  const path = (key) => `.pairingbuddy/run/task/artifacts/${key}.json`;
  const ONE_CASE = [{ scenario_id: "s1", description: "the bug", test_cases: [{ test_case_id: "t1", description: "it no longer happens" }] }];
  const scenarios = (repo, attempt, list = ONE_CASE) => writeArtifact(repo, SCENARIOS_KEY(attempt), { pb_key: SCENARIOS_KEY(attempt), ambiguity: "", scenarios: list, family_none_reason: "no other place shares the mechanism" });
  const stagesWith = (attempt) => ({ stages: [{ name: "code-scenarios", status: "done", attempt }] });

  // Scenario: empty-handoffs. The tests stage cannot start from scenarios with no test case, so it is told to send the
  // run back to the scenarios stage rather than spend its own tries on them.
  test("says to send the run back when the scenarios that stand have no test case", () => {
    const repo = makeRepo({ rows: null, ledger: stagesWith(1) });
    scenarios(repo, 1, []);

    const state = assertPasses(pb(repo, "tdd", "state"));

    assert.equal(state.sendBack, "the scenarios step returned no test cases, so the tests step would have nothing to write tests from");
  });

  test("names the scenarios of the attempt that stands, and no tests on a first run", () => {
    const repo = makeRepo({ rows: null, ledger: stagesWith(2) });
    scenarios(repo, 1);
    scenarios(repo, 2);

    const state = assertPasses(pb(repo, "tdd", "state"));

    assert.deepEqual(state, { ok: true, scenarios: path(SCENARIOS_KEY(2)), tests: null, red: [], green: [], covered: [], cut: [], cutPresent: [] });
  });

  test("lists the tests the human cut, so the stage skips them whatever the test list says", () => {
    const cut = [{ id: "t2", reason: "already covered", at: "2026-01-01T00:00:00.000Z", selector: { runner_id: "fake", test_file: "tests/a.mjs", test_function: "t2" } }];
    const repo = makeRepo({ rows: [row("t1"), row("t2")], ledger: { ...stagesWith(1), tests: { cut } } });
    scenarios(repo, 1);

    const state = assertPasses(pb(repo, "tdd", "state"));

    assert.deepEqual(state.cut, ["t2"]);
  });

  test("names each cut test whose code is still in its file, so the placeholders agent can remove it", () => {
    const selector = (id) => ({ runner_id: "fake", test_file: "tests/a.mjs", test_function: id });
    const cut = ["t2", "t3"].map((id) => ({ id, reason: "already covered", at: "2026-01-01T00:00:00.000Z", selector: selector(id) }));
    const repo = makeRepo({ rows: [row("t1"), row("t2")], ledger: { ...stagesWith(1), tests: { cut } } });
    repo.write("tests/a.mjs", "def t1():\n    pass\n\ndef t2():\n    raise NotImplementedError\n");
    scenarios(repo, 1);

    const state = assertPasses(pb(repo, "tdd", "state"));

    assert.deepEqual(state.cutPresent, [{ id: "t2", test_file: "tests/a.mjs", test_function: "t2" }]);
  });

  // Live: three cut tests were named as still there after the commit that removed them landed, and the test list was
  // refused until the stage stopped. A cut test is there only while its file declares it as a test: its name left in a
  // longer test's name, a describe block or a comment is no test.
  test("names no cut test whose name the file holds only as other text", () => {
    const cut = [{ id: "t2", reason: "already covered", at: "2026-01-01T00:00:00.000Z", selector: { runner_id: "fake", test_file: "tests/a.mjs", test_function: "rejects an order" } }];
    const repo = makeRepo({ rows: [row("t1")], ledger: { ...stagesWith(1), tests: { cut } } });
    repo.write("tests/a.mjs", 'describe("rejects an order", () => {\n  // rejects an order was cut\n  test("rejects an order with no lines", () => {\n    expect(place([])).toBe(false);\n  });\n});\n');
    scenarios(repo, 1);

    const state = assertPasses(pb(repo, "tdd", "state"));

    assert.deepEqual(state.cutPresent, []);
  });

  // A test pb saw skipped at its RED is never taken out of its file: pb cut it from the task as one that cannot run here,
  // and it stays for a person to run (a doubt at publish).
  test("leaves out a cut test pb kept because it was skipped where pb runs single tests", () => {
    const selector = (id) => ({ runner_id: "fake", test_file: "tests/a.mjs", test_function: id });
    const cut = [{ id: "t2", reason: "pb cut it in auto mode: it needs an environment this run does not give", at: "2026-01-01T00:00:00.000Z", selector: selector("t2"), by: "pb", kept: "it skips unless NEEDS_SERVICE is set" }];
    const repo = makeRepo({ rows: [row("t1"), row("t2")], ledger: { ...stagesWith(1), tests: { cut } } });
    repo.write("tests/a.mjs", "def t1():\n    pass\n\ndef t2():\n    assert stores()\n");
    scenarios(repo, 1);

    const state = assertPasses(pb(repo, "tdd", "state"));

    assert.deepEqual(state.cutPresent, []);
  });

  test("names the task's final checks with their newest results, for the coverage check", () => {
    const finalChecks = [{ id: "dev-db", result: "fail", note: "a", at: "2026-01-01T00:00:00.000Z" }, { id: "dev-db", result: "pass", note: "b", at: "2026-01-01T00:01:00.000Z" }];
    const repo = makeRepo({ rows: [row("t1")], ledger: { ...stagesWith(1), finalChecks } });
    scenarios(repo, 1);

    const state = assertPasses(pb(repo, "tdd", "state"));

    assert.deepEqual(state.finalChecks, [{ id: "dev-db", result: "pass" }]);
  });

  // Live, a base-merge Mend (2026-12-16): tests built for "full-suite-passes" and "lint-and-format-clean" kept the suite
  // red. pb takes such a test off the task itself, as a final check it runs, names its code for removal, and carries no
  // earlier list past it; the scenarios that list it go back to be enumerated again.
  test("cuts a built test whose case is a final check and names its code for removal", () => {
    const finalRow = row("full-suite-passes", { test_case_id: "full-suite-passes", test_case_description: "the full suite and lint pass", test_function: "full_suite_passes" });
    const selector = { runner_id: "fake", test_file: "tests/a.mjs", test_function: "full_suite_passes" };
    const perTest = { t1: { selector: {}, red: { done: true }, green: { done: true } }, "full-suite-passes": { selector, red: { done: true }, green: { done: true } } };
    const repo = makeRepo({ rows: null, ledger: { stages: [{ name: "code-scenarios", status: "done", attempt: 1 }], tests: { perTest } } });
    writeTests(repo, [row(), finalRow], `${STAGE}.create-test-placeholders.-.r1.a1`);
    repo.write("tests/a.mjs", "def t1():\n    pass\n\ndef full_suite_passes():\n    run_the_suite()\n");
    scenarios(repo, 1, [{ scenario_id: "s1", description: "the merge", test_cases: [{ test_case_id: "t1", description: "it keeps both sides" }, { test_case_id: "full-suite-passes", description: "the full suite and lint pass" }] }]);

    const state = assertPasses(pb(repo, "tdd", "state"));

    assert.deepEqual(state.cut, ["full-suite-passes"]);
    assert.deepEqual(state.cutPresent, [{ id: "full-suite-passes", test_file: "tests/a.mjs", test_function: "full_suite_passes" }]);
    assert.equal(state.carry, undefined, "no earlier list is carried while a cut test's code is still there");
    assert.equal(state.sendBack, undefined, "pb's own cut settles it: the scenarios are not sent back");
    const [cut] = repo.ledger().tests.cut;
    assert.equal(cut.by, "pb");
    assert.match(cut.reason, /final check pb runs itself/);
    assert.equal(repo.ledger().tests.perTest["full-suite-passes"], undefined, "its evidence is off the task");
  });

  // The build writes tests from the scenarios the scenarios stage handed on at its finish (handedOn), the ones G:scenarios
  // passed: it reads that record and recomputes nothing, so a later return standing beside it never stops the build.
  test("reads the scenarios the scenarios stage handed on, never stopping on another return beside them", () => {
    const handedOn = { key: SCENARIOS_KEY(1), sha256: "0".repeat(64) };
    const repo = makeRepo({ rows: null, ledger: { stages: [{ name: "code-scenarios", status: "done", attempt: 1, handedOn }] } });
    scenarios(repo, 1);
    scenarios(repo, 2);

    const state = assertPasses(pb(repo, "tdd", "state"));

    assert.equal(repo.ledger().stop, null);
    assert.match(state.scenarios, new RegExp(`${SCENARIOS_KEY(1)}\\.json$`));
  });

  // Live, a Mend (2026-12-16): the build read the scenarios from before their fix and built 8 tests where the fix kept 2.
  // A built test whose case the scenarios' fix dropped is taken off the task by pb, and its code named for removal.
  test("cuts a built test whose case the scenarios' fix dropped, and names its code for removal", () => {
    const selector = { runner_id: "fake", test_file: "tests/a.mjs", test_function: "t2" };
    const perTest = { t1: { selector: {}, red: { done: true }, green: { done: true } }, t2: { selector, red: { done: true }, green: { done: true } } };
    const repo = makeRepo({ rows: null, ledger: { ...stagesWith(1), tests: { perTest } } });
    writeTests(repo, [row("t1", { test_case_id: "t1" }), row("t2", { test_case_id: "dropped" })], `${STAGE}.create-test-placeholders.-.r1.a1`);
    repo.write("tests/a.mjs", "def t1():\n    pass\n\ndef t2():\n    pass\n");
    scenarios(repo, 1, [{ scenario_id: "s1", description: "the bug", test_cases: [{ test_case_id: "t1", description: "it no longer happens" }, { test_case_id: "dropped", description: "redundant" }] }]);
    const fixKey = "code-scenarios.fix.g1.r2.a1";
    writeArtifact(repo, fixKey, { pb_key: fixKey, ambiguity: "", scenarios: ONE_CASE, family_none_reason: "no other place shares the mechanism" });

    const state = assertPasses(pb(repo, "tdd", "state"));

    assert.equal(state.scenarios, path(fixKey));
    assert.deepEqual(state.cut, ["t2"]);
    assert.deepEqual(state.cutPresent, [{ id: "t2", test_file: "tests/a.mjs", test_function: "t2" }]);
    const [cut] = repo.ledger().tests.cut;
    assert.deepEqual([cut.by, cut.reason], ["pb", "its test case is no longer in the scenarios G:scenarios passed"]);
  });

  test("tdd-state-refuses-without-test-config", () => {
    const repo = makeRepo({ rows: null, ledger: stagesWith(1) });
    scenarios(repo, 1);
    rmSync(join(repo.dir, ".pairingbuddy", "test-config.json"));

    assertRefused(repo, repo.head(), pb(repo, "tdd", "state"), /missing .*test-config\.json/);
  });

  test("names the newest rows and what tests{} holds as done", () => {
    const repo = makeRepo({
      rows: null,
      ledger: {
        ...stagesWith(1),
        tests: { perTest: { t1: { selector: {}, red: { done: true }, green: { done: true } }, t2: { selector: {}, red: { done: true }, green: { done: false } }, t3: { selector: {}, red: { done: false } } } },
      },
    });
    scenarios(repo, 1);
    writeTests(repo, [row()], `${STAGE}.create-test-placeholders.-.r1.a1`);

    const state = assertPasses(pb(repo, "tdd", "state"));

    assert.equal(state.tests, path(`${STAGE}.create-test-placeholders.-.r1.a1`));
    assert.deepEqual(state.red, ["t1", "t2"]);
    assert.deepEqual(state.green, ["t1"]);
  });

  test("no scenarios refuses", () => {
    const repo = makeRepo({ rows: null, ledger: stagesWith(1) });

    assertRefused(repo, repo.head(), pb(repo, "tdd", "state"), /scenarios/);
  });

  test("takes no selector", () => {
    const repo = makeRepo({ rows: null });

    assertRefused(repo, repo.head(), pb(repo, "tdd", "state", "t1"), /usage/, 2);
  });
});

describe("pb stage stop", IN_PARALLEL, () => {
  for (const reason of ["tests-red", "step-failed"]) {
    test(`${reason} stops the run, and stage fail clears it`, () => {
      const repo = makeRepo();

      assertPasses(pb(repo, "stage", "stop", reason));

      assert.match(repo.ledger().stop.reason, new RegExp(reason));
      assertPasses(pb(repo, "stage", "fail"));
      assert.equal(repo.ledger().stop, null);
    });
  }

  // The stage script only knows a step ran out of tries; the CLI saw each refusal, so the stop names the last one.
  test("step-failed names the step its tries ran out on and the last refusal, counting the tries", () => {
    const repo = makeRepo();
    greenReady(repo, { outcomes: { "tests/a.mjs::t1": 1 } });
    step(repo, "green", greenKey());
    repo.outcomes({ "tests/a.mjs::t1": 2 });
    writeArtifact(repo, greenKey("t1", 2), fileReturn(greenKey("t1", 2), { files_changed: ["src.mjs"] }));
    step(repo, "green", greenKey("t1", 2));

    assertPasses(pb(repo, "stage", "stop", "step-failed"));

    const { stop } = repo.ledger();
    assert.equal(stop.why, "build test by test: GREEN for t1 was refused 2 times", "the stop names the stage the step belongs to");
    assert.match(stop.detail, /The last refusal: test t1 is not GREEN: exit 2/);
    assert.ok(stop.options.length > 0, "it says what the human can do");
    assert.doesNotMatch(JSON.stringify(stop), /tests\{\}/, "no internal names");
    const status = assertPasses(pb(repo, "status"));
    assert.deepEqual([status.stop.why, status.stop.detail, status.stop.options], [stop.why, stop.detail, stop.options], "pb status gives them as fields");
  });

  test("step-failed sums up the runner output its last refusal quoted, and keeps the raw text for the report", () => {
    const repo = makeRepo();
    const text = "the tests failed, so nothing was committed. runner pytest failed with exit code 1. Its output:\nhe hash was recorded\\n ok 1 - a ledger\\n---\nFAILED tests/test_js_suite.py::test_js[gate] - AssertionError\n== 1 failed, 9 passed in 3.00s ==\n";
    writeFileSync(join(repo.taskDir, "last-refusal.json"), JSON.stringify({ stage: STAGE, attempt: ATTEMPT, step: "fix", item: "g1", count: 1, text }));

    assertPasses(pb(repo, "stage", "stop", "step-failed"));

    const { stop } = repo.ledger();
    assert.match(stop.detail, /The last refusal: the tests failed, so nothing was committed\. runner pytest failed with exit code 1: 1 test failed: tests\/test_js_suite\.py::test_js\[gate\]$/);
    assert.doesNotMatch(stop.detail, /\\n|Its output/);
    assert.equal(stop.output, text);
  });

  test("step-failed names the failing test even when the refusal's output runs past what the stop keeps of it", () => {
    const repo = makeRepo();
    // The runner itself is committed: a change to a tracked file during the run is a step's to list.
    const loud = `console.log(${JSON.stringify(`${"noise line\n".repeat(80)}FAILED tests/a.mjs::t1 - boom`)}); process.exit(1);`;
    repo.write("fake.mjs", loud);
    git(repo.dir, "commit", "-q", "-am", "a loud runner");
    greenReady(repo, { outcomes: { "tests/a.mjs::t1": 1 } });
    step(repo, "green", greenKey());

    assertPasses(pb(repo, "stage", "stop", "step-failed"));

    assert.match(repo.ledger().stop.detail, /1 test failed: tests\/a\.mjs::t1$/);
  });

  test("a stop already there stands", () => {
    // Guards that a second pb stage stop does not replace an existing stop (checked by its reason).
    const repo = makeRepo({ ledger: { stop: { reason: "the first one", seq: 1, code: "step-failed" } } });

    assertPasses(pb(repo, "stage", "stop", "tests-red"));

    assert.equal(repo.ledger().stop.reason, "the first one");
  });

  for (const args of [[], ["why not"], ["tests-red", "extra"], ["constructor"]]) {
    test(`stage stop ${JSON.stringify(args)} is a usage error`, () => {
      const repo = makeRepo();

      assertRefused(repo, repo.head(), pb(repo, "stage", "stop", ...args), /usage/, 2);
      assert.equal(repo.ledger().stop, null);
    });
  }

  test("with no active stage it changes nothing", () => {
    const repo = makeRepo({ ledger: { stage: { name: STAGE, status: "done", runId: "wf_1", attempt: 1, startedAt: null } } });

    assertRefused(repo, repo.head(), pb(repo, "stage", "stop", "tests-red"), /no stage is active/);
    assert.equal(repo.ledger().stop, null);
  });
});

describe("stage finish and the report", IN_PARALLEL, () => {
  const finishable = (rows = [row()]) => makeRepo({ rows, ledger: { stages: [{ name: "code-scenarios", status: "done", attempt: 1 }], gates: { "G:scenarios": { source: "auto" } } } });
  const placeholdersDone = (repo) => {
    writeArtifact(repo, TESTS_KEY, { pb_key: TESTS_KEY, ambiguity: "", commit_subject: "x", files_changed: [], tests: JSON.parse(readFileSync(join(repo.taskDir, "artifacts", `${TESTS_KEY}.json`), "utf8")).tests });
    assertPasses(step(repo, "placeholders", TESTS_KEY));
  };

  test("a test with no GREEN keeps the stage from finishing: it goes back to its cycle until that stalls, then stops the run", () => {
    const repo = finishable();
    placeholdersDone(repo);
    redDone(repo);

    for (let n = 1; n < STALL_AFTER; n += 1) {
      const sent = assertPasses(pb(repo, "stage", "finish"));
      assert.equal(sent.finished, false);
      assert.deepEqual(sent.rebuild, [{ id: "t1", why: "its cycle never closed" }]);
      assert.equal(repo.ledger().stop, null);
      redDone(repo);
    }

    const result = pb(repo, "stage", "finish");

    assert.equal(result.code, 1);
    assert.match(result.stderr, /tests of this task not built \(t1\)/);
    assert.match(repo.ledger().stop.why, /tests not built/);
  });

  // Live, T14 Task 140 (2026-12-21): the test sent back to RED once was rewritten with a new flaw GREEN named exactly, and
  // the build's end ran only its GREEN again, which pb refused as before, so the unit parked. Once more means its RED too.
  test("a test whose GREEN never passed goes back to its RED at the build's end, with what GREEN said", () => {
    const repo = finishable();
    placeholdersDone(repo);
    greenReady(repo, { outcomes: { "tests/a.mjs::t1": 1 }, over: { ambiguity: "the test reads a file publish deletes" } });
    step(repo, "green", greenKey());

    const first = assertPasses(pb(repo, "stage", "finish"));

    assert.match(first.rebuild[0].why, /GREEN said: the test reads a file publish deletes/);
    assert.equal(repo.ledger().tests.perTest.t1.red, undefined, "its RED is open again");
  });

  // A fact of the machine is read from the machine: a test set aside for a missing program comes back to its RED once the
  // program is found on PATH, and stays set aside while it is not.
  const blockedOn = (repo, program) => updateLedger(repo.ledgerPath, (current) => ({ ...current, tests: { ...current.tests, perTest: { t1: { selector: { runner_id: "fake", test_file: "tests/a.mjs", test_function: "t1" }, red: { done: false, blocked: { vars: [], missing: [program], why: "w", how: "h" } } } } } }));
  test("a test set aside for a missing program goes back to its RED once the machine has the program", () => {
    const repo = finishable();
    placeholdersDone(repo);
    blockedOn(repo, "widgetctl");
    const bin = makeDir("pb-bin-");
    writeFileSync(join(bin, "widgetctl"), "#!/bin/sh\n", { mode: 0o755 });
    const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, "stage", "finish"], { cwd: repo.dir, encoding: "utf8", env: { ...gitEnv(), PATH: `${bin}:${process.env.PATH}` } });

    assert.equal(status, 0, stderr);
    assert.deepEqual(pbJson(stdout).rebuild.map(({ id }) => id), ["t1"]);
  });

  test("a test set aside for a missing program the machine still lacks is never rebuilt", () => {
    const repo = finishable();
    placeholdersDone(repo);
    blockedOn(repo, "widgetctl");

    const result = pb(repo, "stage", "finish");

    assert.match(result.stderr, /never ran here \(t1\)/);
  });

  test("a test the human cut, still in the test list, does not keep the stage from finishing", () => {
    const repo = finishable([row("t1"), row("t2")]);
    placeholdersDone(repo);
    greenReady(repo);
    assertPasses(step(repo, "green", greenKey()));
    coverageDone(repo);
    assertPasses(pb(repo, "human", "cut-test", "t2", "--reason", "already covered"));

    assertPasses(pb(repo, "stage", "finish"));
  });

  test("every test through RED and GREEN finishes it, and the report carries the RED excerpt per test", () => {
    const repo = finishable();
    placeholdersDone(repo);
    greenReady(repo);
    assertPasses(step(repo, "green", greenKey()));
    coverageDone(repo);

    assertPasses(pb(repo, "stage", "finish"));

    const { report } = assertPasses(pb(repo, "stage", "report"));
    assert.deepEqual(report.redEvidence.map(({ test_id, exitCodes }) => ({ test_id, exitCodes })), [{ test_id: "t1", exitCodes: [1] }]);
    assert.match(report.redEvidence[0].excerpt, /ran tests\/a\.mjs::t1/);
    assert.ok(report.notCovered.some((line) => /read the excerpts/.test(line)), "exit codes still prove no reason");
  });

  test("a later stage's report does not repeat the excerpts", () => {
    const repo = finishable();
    placeholdersDone(repo);
    greenReady(repo);
    assertPasses(step(repo, "green", greenKey()));
    coverageDone(repo);
    assertPasses(pb(repo, "stage", "finish"));
    updateLedger(repo.ledgerPath, (ledger) => ({ ...ledger, stage: { ...ledger.stage, name: "code-safety-net", status: "active", attempt: 1 }, tests: { ...ledger.tests, full: { stage: "code-safety-net", attempt: 1, passed: true, red: false, runs: [], head: repo.head() } } }));
    const key = "code-safety-net.update-documentation.-.r1.a1";
    writeArtifact(repo, key, { pb_key: key, ambiguity: "", commit_subject: "x", files_changed: [] });
    assertPasses(step(repo, "docs", key));

    assertPasses(pb(repo, "stage", "finish"));

    assert.deepEqual(assertPasses(pb(repo, "stage", "report")).report.redEvidence, []);
  });

  test("a re-run that had nothing left to do finishes on evidence from earlier attempts", () => {
    const repo = finishable();
    placeholdersDone(repo);
    greenReady(repo);
    assertPasses(step(repo, "green", greenKey()));
    updateLedger(repo.ledgerPath, (ledger) => ({ ...ledger, stage: { ...ledger.stage, attempt: 3 } }));
    const key = `${STAGE}.create-test-placeholders.-.r1.a3`;
    writeTests(repo, [row()], key);
    assertPasses(step(repo, "placeholders", key));
    coverageDone(repo, 3);

    assertPasses(pb(repo, "stage", "finish"));
  });

  test("every test through RED and GREEN is not enough with no coverage check at this attempt", () => {
    const repo = finishable();
    placeholdersDone(repo);
    greenReady(repo);
    assertPasses(step(repo, "green", greenKey()));
    coverageDone(repo, ATTEMPT - 1);

    const result = pb(repo, "stage", "finish");

    assert.equal(result.code, 1);
    assert.match(result.stderr, /artifact:verify-test-coverage has no return at attempt 2/);
  });

  test("the report's excerpt is bounded, because the main context reads it", () => {
    const repo = finishable();
    repo.write("fake.mjs", `${FAKE_TESTS.replace('console.log("ran " + selected);', 'console.log("x".repeat(6000));')}\n`);
    git(repo.dir, "add", "fake.mjs");
    git(repo.dir, "commit", "-q", "-m", "noisy");
    placeholdersDone(repo);
    greenReady(repo);
    assertPasses(step(repo, "green", greenKey()));
    coverageDone(repo);
    assertPasses(pb(repo, "stage", "finish"));

    const { report } = assertPasses(pb(repo, "stage", "report"));

    assert.ok(report.redEvidence[0].excerpt.length <= 1024, `kept ${report.redEvidence[0].excerpt.length}`);
  });
});

// node --test exits 0 when --test-name-pattern matches nothing, counting the file itself as one passing test. A run that
// ran no test proves nothing, at GREEN or at a later RED, so it is refused by that name.
describe("a selected run that ran no test", IN_PARALLEL, () => {
  const NODE_RUNNER = { command: "node --test", file_pattern: "*.test.mjs", selector_template: ["--test-name-pattern=^{test_function}$", "{test_file}"] };
  const REAL = 'import { test } from "node:test";\ntest("t1", () => {});\n';
  const nodeRow = (test_function) => row("t1", { test_file: "tests/real.test.mjs", test_function });
  const redStood = { tests: { perTest: { t1: { selector: {}, red: { stage: STAGE, attempt: ATTEMPT, passed: true, done: true, exitCodes: [1] } } } } };

  function nodeRepo(testFunction, { rows = [nodeRow(testFunction)], ledger = redStood } = {}) {
    const repo = makeRepo({ runnerConfig: NODE_RUNNER, rows, ledger });
    repo.write("tests/real.test.mjs", REAL);
    git(repo.dir, "add", "tests/real.test.mjs");
    git(repo.dir, "commit", "-q", "-m", "the test as RED committed it");
    repo.write("src.mjs", "fixed\n");
    writeArtifact(repo, greenKey(), fileReturn(greenKey(), { commit_subject: "stop the crash", files_changed: ["src.mjs"] }));
    return repo;
  }

  test("GREEN whose selector matches no test is refused, saying no test ran", () => {
    const repo = nodeRepo("nothing");
    const seed = repo.head();

    assertRefused(repo, seed, step(repo, "green", greenKey()), /ran no test: its selector matched none/);
  });

  test("an earlier closed test whose selector matches none fails GREEN's check by that name", () => {
    const earlier = row("t0", { test_file: "tests/real.test.mjs", test_function: "nothing" });
    const ledger = { tests: { perTest: { ...redStood.tests.perTest, t0: { selector: {}, red: { done: true }, green: { done: true } } } } };
    const repo = nodeRepo("t1", { rows: [earlier, nodeRow("t1")], ledger });
    const seed = repo.head();

    assertRefused(repo, seed, step(repo, "green", greenKey()), /test t0 .*ran no test: its selector matched none/);
  });

  test("GREEN whose selector matches the test passes", () => {
    const repo = nodeRepo("t1");

    assertPasses(step(repo, "green", greenKey()));
  });

  // Live (an older pb): `it.each(rows)("handles %s")` was selected by its template, matched nothing, and four failing
  // tests passed. The selector matches every case the template expands to, so the run speaks for them.
  test("RED of a test declared with a templated name selects its cases, and their failure is its RED", () => {
    const templated = 'import { test } from "node:test";\nimport assert from "node:assert/strict";\nfor (const what of ["empty", "full"]) test("handles " + what, () => assert.fail("no widget yet"));\n';
    const repo = makeRepo({ runnerConfig: NODE_RUNNER, rows: [nodeRow("handles %s")] });
    repo.write("tests/real.test.mjs", templated);
    writeArtifact(repo, redKey(), fileReturn(redKey(), { commit_subject: "cover the widget cases", files_changed: ["tests/real.test.mjs"] }));

    assertPasses(step(repo, "red", redKey()));
    const red = repo.ledger().tests.perTest.t1.red;
    assert.equal(red.passed, true);
    assert.match(red.excerpt, /handles (empty|full)/);
  });
});

// A test its runner skips (describe.skipIf on a missing environment, it.skip, a skip marker) ran nothing: it is no RED, no
// GREEN, and pb runs it again under its runner's full_env when test-config.json names one.
describe("a selected test its runner skips", IN_PARALLEL, () => {
  const SKIPS = { skipUnless: "TODO_DB_URL", then: 0 };

  test("GREEN whose test was skipped is refused, saying a skipped test is no GREEN", () => {
    const repo = makeRepo();
    greenReady(repo, { outcomes: { "tests/a.mjs::t1": SKIPS } });
    const seed = repo.head();
    const refused = step(repo, "green", greenKey());

    assertRefused(repo, seed, refused, /test t1 ran no test: its runner skipped t1/);
    assert.match(refused.stderr, /no RED, no GREEN and covers nothing/);
  });

  test("RED whose test was skipped is refused rather than taken as passing at once", () => {
    const repo = makeRepo({ outcomes: { "tests/a.mjs::t1": { skipUnless: "TODO_DB_URL", then: 1 } } });
    repo.write("tests/a.mjs", "real test\n");
    writeArtifact(repo, redKey(), fileReturn(redKey(), { commit_subject: "cover the crash", files_changed: ["tests/a.mjs"] }));

    assertRefused(repo, repo.head(), step(repo, "red", redKey()), /test t1 ran no test: its runner skipped t1/);
  });

  // Live (2026-12-25): a RED whose test skips unless an opt-in variable is set was refused as skipped on every try, 40 RED
  // agents in all, and nothing named what it lacked. pb reads the guard and names the variable on the first try, and the
  // step's tries end at once: no new try can set it.
  const GUARDED = 'describe.skipIf(!process.env.NEEDS_SERVICE)("store", () => {\n  it("t1", () => {\n    expect(read()).toBe(1);\n  });\n});\n';

  test("RED whose test skips on a variable no full_env gives names it on the first try, ends its tries, and records the blocker", () => {
    const repo = makeRepo({ outcomes: { "tests/a.mjs::t1": { skipUnless: "NEEDS_SERVICE", then: 1 } } });
    repo.write("tests/a.mjs", GUARDED);
    writeArtifact(repo, redKey(), fileReturn(redKey(), { files_changed: ["tests/a.mjs"] }));

    const refused = step(repo, "red", redKey());

    assertRefused(repo, repo.head(), refused, /skips it unless NEEDS_SERVICE is set, and no full_env of runner fake/);
    assert.match(refused.stderr, /runners\.fake\.full_setup_commands/, "it says how test-config.json can give it");
    assert.match(refused.stderr, /^pb: nothing new: /m, "the step's tries end here");
    assert.deepEqual(repo.ledger().tests.perTest.t1.red.blocked.missing, ["NEEDS_SERVICE"]);
  });

  test("with full_setup_commands, pb starts what the test needs before it runs it again under full_env", () => {
    const repo = makeRepo({ runnerConfig: { full_env: { NEEDS_SERVICE: "1" }, full_setup_commands: ["node .git/setup.mjs"] }, outcomes: { "tests/a.mjs::t1": { skipUnless: "NEEDS_SERVICE", then: 1 } } });
    repo.write(".git/setup.mjs", 'import { writeFileSync } from "node:fs";\nwriteFileSync(".git/service-up", "1");\n');
    repo.write("tests/a.mjs", GUARDED);
    writeArtifact(repo, redKey(), fileReturn(redKey(), { files_changed: ["tests/a.mjs"] }));

    assertPasses(step(repo, "red", redKey()));

    assert.equal(existsSync(join(repo.dir, ".git", "service-up")), true, "the setup ran");
    assert.equal(repo.ledger().tests.perTest.t1.red.done, true);
  });

  test("a test still skipped under its full_env is blocked on what is not running, with the setup's error", () => {
    const repo = makeRepo({ runnerConfig: { full_env: { NEEDS_SERVICE: "1" }, full_setup_commands: ["node -e process.exit(3)"] }, outcomes: { "tests/a.mjs::t1": { skipUnless: "STORES_UP", then: 1 } } });
    repo.write("tests/a.mjs", GUARDED);
    writeArtifact(repo, redKey(), fileReturn(redKey(), { files_changed: ["tests/a.mjs"] }));

    const refused = step(repo, "red", redKey());

    assertRefused(repo, repo.head(), refused, /still skipped under its runner's full_env \(NEEDS_SERVICE\), so what it needs is not running: the full setup failed: the setup command node -e process\.exit\(3\) failed/);
    assert.match(refused.stderr, /^pb: nothing new: /m);
  });

  // The full setup brings up services (a database, a queue): it runs once in a run, not before every test.
  const COUNTING_SETUP = 'import { appendFileSync } from "node:fs";\nappendFileSync(".git/setups", "1\\n");\n';
  const setupsRun = (repo) => (existsSync(join(repo.dir, ".git", "setups")) ? readFileSync(join(repo.dir, ".git", "setups"), "utf8").trim().split("\n").length : 0);
  const redOf = (repo, id) => {
    writeArtifact(repo, redKey(id), fileReturn(redKey(id), { files_changed: ["tests/a.mjs"] }));
    return step(repo, "red", redKey(id));
  };

  test("the full setup runs once in a run: a second skipped test runs under full_env without starting it again", () => {
    const outcomes = { "tests/a.mjs::t1": { skipUnless: "NEEDS_SERVICE", then: 1 }, "tests/a.mjs::t2": { skipUnless: "NEEDS_SERVICE", then: 1 } };
    const repo = makeRepo({ runnerConfig: { full_env: { NEEDS_SERVICE: "1" }, full_setup_commands: ["node .git/setup.mjs"] }, outcomes, rows: [row("t1"), row("t2")] });
    repo.write(".git/setup.mjs", COUNTING_SETUP);
    repo.write("tests/a.mjs", "real t1\nreal t2\n");

    assertPasses(redOf(repo, "t1"));
    assertPasses(redOf(repo, "t2"));

    assert.equal(setupsRun(repo), 1);
    assert.equal(repo.ledger().tests.perTest.t2.red.done, true);
  });

  // A reused setup stands only while what it was made from is unchanged (Progress rule 3): the declared commands as they
  // stand, the lock files and the compose files at HEAD.
  const changedSinceSetup = {
    "a declared setup command": (repo) => repo.write(".pairingbuddy/test-config.json", JSON.stringify(config({ full_env: { NEEDS_SERVICE: "1" }, full_setup_commands: ["node .git/setup.mjs orders"] }))),
    "the compose file": (repo) => {
      repo.write("compose.yaml", "services:\n  orders:\n    image: orders\n  widget:\n    image: widget\n");
      git(repo.dir, "commit", "-q", "-am", "add widget");
    },
  };
  for (const [what, change] of Object.entries(changedSinceSetup)) {
    test(`a change to ${what} reruns the full setup before the next single full-tier test`, () => {
      const outcomes = { "tests/a.mjs::t1": { skipUnless: "NEEDS_SERVICE", then: 1 }, "tests/a.mjs::t2": { skipUnless: "NEEDS_SERVICE", then: 1 } };
      const repo = makeRepo({ runnerConfig: { full_env: { NEEDS_SERVICE: "1" }, full_setup_commands: ["node .git/setup.mjs"] }, outcomes, rows: [row("t1"), row("t2")] });
      repo.write(".git/setup.mjs", COUNTING_SETUP);
      repo.write("compose.yaml", "services:\n  orders:\n    image: orders\n");
      git(repo.dir, "add", "compose.yaml");
      git(repo.dir, "commit", "-q", "-m", "add orders");
      repo.write("tests/a.mjs", "real t1\nreal t2\n");
      assertPasses(redOf(repo, "t1"));

      change(repo);
      assertPasses(redOf(repo, "t2"));

      assert.equal(setupsRun(repo), 2);
    });
  }

  test("a test still skipped after a setup this run already ran gets the setup once more before pb calls it blocked", () => {
    const outcomes = { "tests/a.mjs::t1": { skipUnless: "file:.git/service-up", then: 1 } };
    const repo = makeRepo({ runnerConfig: { full_env: { NEEDS_SERVICE: "1" }, full_setup_commands: ["node .git/setup.mjs"] }, outcomes });
    repo.write(".git/setup.mjs", 'import { appendFileSync, writeFileSync } from "node:fs";\nappendFileSync(".git/setups", "1\\n");\nwriteFileSync(".git/service-up", "1");\n');
    repo.write("tests/a.mjs", "real t1\n");
    // The run's setup ran earlier, and what it started has stopped since.
    assertPasses(pb(repo, "test", "--full"));
    rmSync(join(repo.dir, ".git", "service-up"));

    assertPasses(redOf(repo, "t1"));

    assert.equal(setupsRun(repo), 2);
  });

  // Cause first: a runner can name the test files that need its full tier (full_test_files). Those run under full_env,
  // after the full setup, from their first single-test run, so their runner never has to report a skip.
  test("a test file the runner's full_test_files names runs under full_env from its first run", () => {
    const repo = makeRepo({ runnerConfig: { full_env: { NEEDS_SERVICE: "1" }, full_setup_commands: ["node .git/setup.mjs"], full_test_files: ["tests/*.mjs"] }, outcomes: { "tests/a.mjs::t1": { skipUnless: "NEEDS_SERVICE", then: 1 } } });
    repo.write(".git/setup.mjs", COUNTING_SETUP);
    repo.write("tests/a.mjs", "real t1\n");

    assertPasses(redOf(repo, "t1"));

    assert.equal(repo.runs().filter(([selected]) => selected === "tests/a.mjs::t1").length, 1, "one run, under full_env: no skipped run first");
    assert.equal(setupsRun(repo), 1);
  });

  // Every run of a test pb makes takes the same environment choice: the recheck of a closed test in a full_test_files
  // file runs under full_env from its first run too.
  test("a closed test in a file full_test_files names is rechecked under full_env from its first run", () => {
    const closed = { selector: { runner_id: "fake", test_file: "tests/b.mjs", test_function: "t0" }, red: { done: true }, green: { done: true } };
    const runnerConfig = { full_env: { NEEDS_SERVICE: "1" }, full_setup_commands: ["node .git/setup.mjs"], full_test_files: ["tests/b.mjs"] };
    const outcomes = { "tests/b.mjs::t0": { skipUnless: "NEEDS_SERVICE", then: 0 }, "tests/a.mjs::t1": 1 };
    const repo = makeRepo({ runnerConfig, rows: [{ ...row("t0"), test_file: "tests/b.mjs" }, row("t1")], outcomes, ledger: { tests: { perTest: { t0: closed } } } });
    repo.write(".git/setup.mjs", COUNTING_SETUP);
    repo.write("tests/a.mjs", "real t1\n");
    repo.write("tests/b.mjs", "real t0\n");

    assertPasses(redOf(repo, "t1"));

    assert.equal(repo.runs().filter(([selected]) => selected === "tests/b.mjs::t0").length, 1, "one run, under full_env: no skipped run first");
  });

  // Never a loop: a test the full setup and full_env could not make run is blocked on its first try, whatever its file
  // says, so the build takes it as a doubt and its tries end.
  test("a test still skipped under full_env after a setup that worked is blocked on its first try, even with no guard pb can read", () => {
    const repo = makeRepo({ runnerConfig: { full_env: { NEEDS_SERVICE: "1" }, full_setup_commands: ["node .git/setup.mjs"] }, outcomes: { "tests/a.mjs::t1": { skipUnless: "OTHER_FLAG", then: 1 } } });
    repo.write(".git/setup.mjs", COUNTING_SETUP);
    repo.write("tests/a.mjs", "real t1\n");

    const refused = redOf(repo, "t1");

    assertRefused(repo, repo.head(), refused, /still skipped under its runner's full_env/);
    assert.match(refused.stderr, /^pb: nothing new: /m);
    assert.equal(typeof repo.ledger().tests.perTest.t1.red.blocked.why, "string");
  });

  test("a full setup that fails is said plainly, and the test is blocked on it", () => {
    const repo = makeRepo({ runnerConfig: { full_env: { NEEDS_SERVICE: "1" }, full_setup_commands: ["node -e process.exit(3)"] }, outcomes: { "tests/a.mjs::t1": { skipUnless: "file:.git/service-up", then: 1 } } });
    repo.write("tests/a.mjs", "real t1\n");

    const refused = redOf(repo, "t1");

    assertRefused(repo, repo.head(), refused, /the full setup failed: the setup command node -e process\.exit\(3\) failed/);
    assert.match(refused.stderr, /^pb: nothing new: /m);
  });

  // Live (80 minutes, no commit): every test of a task started a program the machine lacked, and each case ran RED and two
  // GREENs, each said it could not judge, and pb skipped the case and rolled back the code it wrote. A missing program is a
  // fact of the machine: the step's work is kept, its tries end at once, and the test waits for the program.
  const SPAWNS = { "tests/a.mjs::t1": { spawns: "widgetctl" } };

  test("RED whose test cannot start a program the machine lacks keeps the test, ends its tries, and records the blocker", () => {
    const repo = makeRepo({ outcomes: SPAWNS });
    const seed = repo.head();
    repo.write("tests/a.mjs", 'test("t1", () => { spawnSync("widgetctl", ["list"]); });\n');
    writeArtifact(repo, redKey(), fileReturn(redKey(), { files_changed: ["tests/a.mjs"] }));

    const refused = step(repo, "red", redKey());

    assert.equal(refused.code, 1, refused.stderr);
    assert.match(refused.stderr, /widgetctl, which this machine does not have/);
    assert.match(refused.stderr, /^pb: nothing new: /m, "the step's tries end here");
    assert.notEqual(repo.head(), seed, "the test is kept");
    assert.deepEqual(repo.committed(), ["tests/a.mjs"]);
    const { red } = repo.ledger().tests.perTest.t1;
    assert.equal(red.done, false, "no RED: it failed for the machine, not the missing behaviour");
    assert.deepEqual(red.blocked.missing, ["widgetctl"]);
  });

  test("GREEN whose test cannot start a program the machine lacks keeps the code, never rolled back, and ends its tries", () => {
    const repo = makeRepo();
    greenReady(repo, { outcomes: SPAWNS });

    const refused = step(repo, "green", greenKey());

    assert.match(refused.stderr, /^pb: nothing new: /m);
    assert.doesNotMatch(refused.stderr, /put back to the last commit/);
    assert.deepEqual(repo.committed(), ["src.mjs"], "the code is kept");
    assert.equal(repo.ledger().tests.perTest.t1.green.done, false);
    assert.deepEqual(repo.ledger().tests.perTest.t1.green.blocked.missing, ["widgetctl"]);
  });

  // Found once: the skip that ends the blocked test's tries sets aside every other open test of the task whose file runs
  // the program, with the same blocker, so no RED or GREEN agent rediscovers it; nothing is rolled back.
  test("the skip of a test blocked on a missing program sets aside the open tests whose files name it as a word, and undoes nothing", () => {
    const rows = [row("t1"), row("t2"), row("t3", { test_file: "tests/b.mjs" })];
    const repo = makeRepo({ outcomes: SPAWNS, rows });
    repo.write("tests/a.mjs", 'test("t1", () => { spawnSync("widgetctl", ["list"]); });\ntest("t2", () => { throw new Error("not implemented"); });\n');
    repo.write("tests/b.mjs", 'test("t3", () => { spawnSync("widgetctl2"); throw new Error("not implemented"); });\n');
    git(repo.dir, "add", "tests/b.mjs");
    git(repo.dir, "commit", "-qm", "add placeholders");
    writeArtifact(repo, redKey(), fileReturn(redKey(), { files_changed: ["tests/a.mjs"] }));
    step(repo, "red", redKey());

    const skipped = assertPasses(pb(repo, "tdd", "skip", "t1"));

    assert.deepEqual(skipped.setAside, ["t2"]);
    assert.equal(skipped.undone, undefined, "nothing rolled back for the machine");
    assert.deepEqual(repo.ledger().tests.perTest.t2.red.blocked.missing, ["widgetctl"]);
    assert.equal(repo.ledger().tests.perTest.t3, undefined);
  });

  test("with full_env in test-config.json, the skipped test runs there and that run judges RED and GREEN", () => {
    const repo = makeRepo({ runnerConfig: { full_env: { TODO_DB_URL: "postgres://localhost/todos" } }, outcomes: { "tests/a.mjs::t1": { skipUnless: "TODO_DB_URL", then: 1 } } });
    redDone(repo);
    repo.outcomes({ "tests/a.mjs::t1": SKIPS });
    repo.write("src.mjs", "fixed\n");
    writeArtifact(repo, greenKey(), fileReturn(greenKey(), { commit_subject: "stop the crash", files_changed: ["src.mjs"] }));

    assertPasses(step(repo, "green", greenKey()));
    assert.equal(repo.ledger().tests.perTest.t1.green.passed, true);
  });
});

describe("the cut step removes a cut test left in its file", IN_PARALLEL, () => {
  const NET_KEY = `code-safety-net.refactor-tests.-.r1.a${ATTEMPT}`;
  const cut = [{ id: "t_cut", reason: "already covered", at: "2026-01-01T00:00:00.000Z", selector: { runner_id: "fake", test_file: "tests/a.mjs", test_function: "t_cut" } }];
  const netRepo = () => {
    const repo = makeRepo({ ledger: { stage: { name: "code-safety-net", status: "active", runId: "wf_1", attempt: ATTEMPT, startedAt: null }, stages: [{ name: STAGE, status: "done", attempt: ATTEMPT }], tests: { cut } } });
    repo.write("tests/a.mjs", "def t1():\n    pass\n\ndef t_cut():\n    raise NotImplementedError\n");
    git(repo.dir, "commit", "-q", "-am", "placeholders");
    return repo;
  };

  test("commits the removal as a test commit and records it on the cut", () => {
    const repo = netRepo();
    repo.write("tests/a.mjs", "def t1():\n    pass\n");
    writeArtifact(repo, NET_KEY, fileReturn(NET_KEY, { commit_subject: "remove the cut test", files_changed: ["tests/a.mjs"] }));

    const done = assertPasses(step(repo, "cut", NET_KEY));

    assert.equal(done.committed, true);
    assert.equal(repo.message(), "test: remove the cut test");
    assert.equal(repo.ledger().tests.cut[0].removed.sha, repo.head());
  });

  test("a cut test still in its file is refused, naming it", () => {
    const repo = netRepo();
    writeArtifact(repo, NET_KEY, fileReturn(NET_KEY, { files_changed: [] }));

    assertRefused(repo, repo.head(), step(repo, "cut", NET_KEY), /t_cut.*still in tests\/a\.mjs/);
  });

  // Live: the removal took whole describe bodies, seven tests of the task nobody cut went with the cut ones, and pb later
  // called their behaviour not built. A step's change is kept only when every test of the task it did not cut is still
  // in its file: one that takes such a test out is refused, naming it, and nothing is committed.
  test("a removal that also takes out a test of the task nobody cut is refused, naming it", () => {
    const repo = netRepo();
    repo.write("tests/a.mjs", "# nothing left\n");
    writeArtifact(repo, NET_KEY, fileReturn(NET_KEY, { commit_subject: "remove the cut test", files_changed: ["tests/a.mjs"] }));

    assertRefused(repo, repo.head(), step(repo, "cut", NET_KEY), /test "t1" out of tests\/a\.mjs/);
    assert.equal(git(repo.dir, "status", "--porcelain", "--", "tests/a.mjs"), "", "the refused change is put away, so no later step builds on it");
  });

  // Live: an answer dropped decision-1, whose row named an older test already passing in the tree, and the build asked to
  // take that real test out of its file. A cut drops only work pb still owes: a test already in the tree stays on the
  // list and in its file, and a step that takes it out is refused; a test not yet built for the cut case still goes.
  const ordersRepo = (rows, cutIds) => {
    const repo = makeRepo({ rows, ledger: { stage: { name: "code-safety-net", status: "active", runId: "wf_1", attempt: ATTEMPT, startedAt: null }, stages: [{ name: STAGE, status: "done", attempt: ATTEMPT }], tests: { cut: cutIds.map((id) => ({ id, reason: "orders over the limit wait for a later task", at: "2026-01-01T00:00:00.000Z" })) } } });
    repo.write("tests/a.mjs", "def t1():\n    pass\n\ndef t_orders():\n    pass\n");
    git(repo.dir, "commit", "-q", "-am", "orders tests");
    repo.write("tests/a.mjs", "def t1():\n    pass\n");
    writeArtifact(repo, NET_KEY, fileReturn(NET_KEY, { commit_subject: "remove the cut test", files_changed: ["tests/a.mjs"] }));
    return repo;
  };
  for (const cutId of ["decision-1", "t_orders"]) {
    test(`cutting ${cutId} never takes out an older orders test already in the tree`, () => {
      const repo = ordersRepo([row("t1"), row("t_orders", { test_case_id: "decision-1", existing: true })], [cutId]);

      assertRefused(repo, repo.head(), step(repo, "cut", NET_KEY), /test "t_orders" out of tests\/a\.mjs/);
    });
  }

  test("cutting decision-1 still drops its orders test not built before the task", () => {
    const repo = ordersRepo([row("t1"), row("t_orders", { test_case_id: "decision-1" })], ["decision-1"]);

    assert.equal(assertPasses(step(repo, "cut", NET_KEY)).committed, true);
  });
});

// A task with no new behaviour (a rebase, a test already written): RED's agent names the existing tests that cover the
// case and takes its placeholder out. pb runs those tests; when they pass, the test is covered by them, not failed.
describe("RED with nothing to write: the case is already covered by existing tests", IN_PARALLEL, () => {
  // existing_case passes while src.mjs holds the code the task wrote, and fails without it.
  const EXISTING_TESTS_THE_FIX = { while: { "src.mjs": "fixed\n" } };
  // The task's own commit of the code, as a step of the run would have made it.
  const taskWrote = (repo) => {
    repo.write("src.mjs", "fixed\n");
    git(repo.dir, "commit", "-q", "-am", "fix");
    const sha = repo.head();
    updateLedger(repo.ledgerPath, (ledger) => ({ ...ledger, commits: [...ledger.commits, sha] }));
  };
  const coveredRepo = (outcome = EXISTING_TESTS_THE_FIX) => {
    const repo = makeRepo({ outcomes: { "tests/a.mjs::existing_case": outcome } });
    onBranch(repo);
    taskWrote(repo);
    repo.write("tests/a.mjs", "def existing_case():\n    pass\n\ndef t1():\n    raise NotImplementedError\n");
    git(repo.dir, "commit", "-q", "-am", "placeholders");
    return repo;
  };
  const alreadyCovered = { existing_tests: [{ test_file: "tests/a.mjs", test_function: "existing_case" }], reason: "the behaviour is already there and existing_case checks it" };

  test("the existing tests pass and the placeholder is gone: the test is covered by them, with the run and each test's proof as evidence", () => {
    const repo = coveredRepo();
    repo.write("tests/a.mjs", "def existing_case():\n    pass\n");
    writeArtifact(repo, redKey(), fileReturn(redKey(), { commit_subject: "drop the placeholder, already covered", files_changed: ["tests/a.mjs"], already_covered: alreadyCovered, mutation: breaking("fixed") }));

    const done = assertPasses(step(repo, "red", redKey()));

    assert.equal(done.outcome, "covered");
    const covered = repo.ledger().tests.perTest.t1.covered;
    assert.equal(covered.done, true);
    assert.equal(covered.guard, "existing");
    assert.deepEqual(covered.existing, alreadyCovered.existing_tests);
    assert.deepEqual(covered.exitCodes, [0]);
    assert.deepEqual(covered.proofs.map(({ test_function: name, proof }) => [name, proof.file]), [["existing_case", "src.mjs"]]);
    assert.equal(readFileSync(join(repo.dir, "src.mjs"), "utf8"), "fixed\n", "the code is back, byte for byte");
  });

  // Live (2026-12-31): the covered row kept naming its removed placeholder, so the coverage check reported it missing, the
  // placeholders step planted it again, that unseated the covered record, and RED dropped it again, on every pass. A test
  // covered by an existing test is that test from then on: its row names it, wherever the build reads the list.
  test("a covered test's row names the existing test that checks it, so a placeholder planted again under the old name unseats nothing", () => {
    const repo = coveredRepo();
    repo.write("tests/a.mjs", "def existing_case():\n    pass\n");
    writeArtifact(repo, redKey(), fileReturn(redKey(), { commit_subject: "drop the placeholder, already covered", files_changed: ["tests/a.mjs"], already_covered: alreadyCovered, mutation: breaking("fixed") }));
    assertPasses(step(repo, "red", redKey()));

    const shown = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "tests-now.json"), "utf8")).tests.find(({ test_id: id }) => id === "t1");
    assert.deepEqual([shown.test_file, shown.test_function], ["tests/a.mjs", "existing_case"]);
    repo.write("tests/a.mjs", "def existing_case():\n    pass\n\ndef t1():\n    raise NotImplementedError\n");
    git(repo.dir, "commit", "-q", "-am", "the placeholder again");
    updateLedger(repo.ledgerPath, (ledger) => ({ ...ledger, stages: [{ name: "code-scenarios", status: "done", attempt: 1 }, ...ledger.stages] }));
    writeArtifact(repo, "code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1", { pb_key: "code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1", ambiguity: "", scenarios: [] });
    assert.deepEqual(assertPasses(pb(repo, "tdd", "state")).covered, ["t1"]);
  });

  // Live (an older pb): existing tests that skip when a database is missing were taken as covering the planned tests, so
  // the build never wrote them. A skipped test covers nothing.
  const skippingRepo = (runnerConfig) => {
    const repo = makeRepo({ runnerConfig, outcomes: { "tests/a.mjs::existing_case": { skipUnless: "TODO_DB_URL", then: EXISTING_TESTS_THE_FIX } } });
    onBranch(repo);
    taskWrote(repo);
    repo.write("tests/a.mjs", "def existing_case():\n    pass\n\ndef t1():\n    raise NotImplementedError\n");
    git(repo.dir, "commit", "-q", "-am", "placeholders");
    repo.write("tests/a.mjs", "def existing_case():\n    pass\n");
    writeArtifact(repo, redKey(), fileReturn(redKey(), { commit_subject: "drop the placeholder, already covered", files_changed: ["tests/a.mjs"], already_covered: alreadyCovered, mutation: breaking("fixed") }));
    return repo;
  };

  test("a claim whose existing test is skipped is refused: a skipped test covers nothing, and the planned test is written", () => {
    const repo = skippingRepo();

    const refused = step(repo, "red", redKey());

    assertRefused(repo, repo.head(), refused, /existing_case in tests\/a\.mjs ran no test: its runner skipped existing_case/);
    assert.match(refused.stderr, /write the planned test so it runs here/);
    assert.equal(repo.ledger().tests.perTest.t1.covered, undefined);
  });

  test("a claim whose existing test is skipped runs it again under its runner's full_env, and the run there decides", () => {
    const repo = skippingRepo({ full_env: { TODO_DB_URL: "postgres://localhost/todos" } });

    assert.equal(assertPasses(step(repo, "red", redKey())).outcome, "covered");
    const covered = repo.ledger().tests.perTest.t1.covered;
    assert.equal(covered.guard, "existing");
    assert.equal(covered.proofs[0].proof?.file, "src.mjs", "the proof ran the test where it runs, so the mutation made it fail");
  });

  test("a claim whose existing test still passes under the mutation goes back to RED once, then is taken with a doubt", () => {
    const repo = coveredRepo(0);
    repo.write("tests/a.mjs", "def existing_case():\n    pass\n");
    writeArtifact(repo, redKey(), fileReturn(redKey(), { commit_subject: "drop the placeholder", files_changed: ["tests/a.mjs"], already_covered: alreadyCovered, mutation: breaking("fixed") }));

    assertRefused(repo, repo.head(), step(repo, "red", redKey()), /existing_case in tests\/a\.mjs passes at once and still passes with src\.mjs changed/);
    assert.equal(assertPasses(step(repo, "red", redKey())).outcome, "covered");
    const [proof] = repo.ledger().tests.perTest.t1.covered.proofs;
    assert.match(proof.doubt, /existing_case in tests\/a\.mjs passes at once and still passes with src\.mjs changed by its mutation/);
    assert.equal(readFileSync(join(repo.dir, "src.mjs"), "utf8"), "fixed\n");
  });

  // Live (2026-12-18): the gaps' behaviours already had tests in the repo. Any test pb proves can fail closes a gap, new
  // or existing.
  test("a row written for an edge gap may name an existing test: proven to fail under its mutation, the gap is built", () => {
    const repo = coveredRepo();
    updateLedger(repo.ledgerPath, (ledger) => ({ ...ledger, tests: { ...ledger.tests, edgeGaps: [{ id: "c", text: "the footer", from: { step: "fix" } }] } }));
    repo.write("tests/a.mjs", "def existing_case():\n    pass\n");
    writeArtifact(repo, redKey(), fileReturn(redKey(), { commit_subject: "drop the placeholder", files_changed: ["tests/a.mjs"], already_covered: alreadyCovered, mutation: breaking("fixed") }));

    assert.equal(assertPasses(step(repo, "red", redKey())).outcome, "covered");
    assert.deepEqual(assertPasses(pb(repo, "status")).edgeGaps, [{ id: "c", text: "the footer", built: true }]);
  });

  test("a claim naming an existing test in another letter case is refused, naming the file's spelling", () => {
    const repo = coveredRepo();
    repo.outcomes({ "tests/a.mjs::Existing_Case": 0 });
    repo.write("tests/a.mjs", "def existing_case():\n    pass\n");
    const claim = { existing_tests: [{ test_file: "tests/a.mjs", test_function: "Existing_Case" }], reason: alreadyCovered.reason };
    writeArtifact(repo, redKey(), fileReturn(redKey(), { commit_subject: "drop the placeholder", files_changed: ["tests/a.mjs"], already_covered: claim }));

    assertRefused(repo, repo.head(), step(repo, "red", redKey()), /Existing_Case.*declares it as existing_case/s);
  });

  test("a claim whose existing tests fail is refused, and the refusal says so", () => {
    const repo = coveredRepo();
    repo.outcomes({ "tests/a.mjs::existing_case": 1 });
    repo.write("tests/a.mjs", "def existing_case():\n    pass\n");
    writeArtifact(repo, redKey(), fileReturn(redKey(), { commit_subject: "drop the placeholder", files_changed: ["tests/a.mjs"], already_covered: alreadyCovered, mutation: breaking("fixed") }));

    assertRefused(repo, repo.head(), step(repo, "red", redKey()), /already covered, but the existing tests it names do not pass or did not run/);
  });

  test("a claim whose change breaks a test an earlier cycle closed is refused, naming it", () => {
    const repo = makeRepo({ rows: [row("t0"), row("t1")], outcomes: { "tests/a.mjs::existing_case": EXISTING_TESTS_THE_FIX, "tests/a.mjs::t0": 1 }, ledger: { tests: { perTest: { t0: CLOSED_T0 } } } });
    taskWrote(repo);
    repo.write("tests/a.mjs", "def existing_case():\n    pass\n\ndef t1():\n    raise NotImplementedError\n");
    git(repo.dir, "commit", "-q", "-am", "placeholders");
    repo.write("tests/a.mjs", "def existing_case():\n    pass\n");
    writeArtifact(repo, redKey(), fileReturn(redKey(), { commit_subject: "drop the placeholder", files_changed: ["tests/a.mjs"], already_covered: alreadyCovered, mutation: breaking("fixed") }));

    assertRefused(repo, repo.head(), step(repo, "red", redKey()), /test t1's RED broke an earlier test of this task[\s\S]*test t0 \(t0 in tests\/a\.mjs\) failed/);
  });

  test("a claim that leaves the placeholder in its file is refused", () => {
    const repo = coveredRepo();
    writeArtifact(repo, redKey(), fileReturn(redKey(), { files_changed: [], already_covered: alreadyCovered, mutation: breaking("fixed") }));

    assertRefused(repo, repo.head(), step(repo, "red", redKey()), /placeholder t1 is still in tests\/a\.mjs/);
  });

  test("a later GREEN checks the covered test through the existing tests it names, not its removed placeholder", () => {
    const repo = makeRepo({ rows: [row("t1"), row("t2", { test_file: "tests/b.mjs" })], outcomes: { "tests/a.mjs::existing_case": EXISTING_TESTS_THE_FIX, "tests/b.mjs::t2": 1 } });
    taskWrote(repo);
    repo.write("tests/a.mjs", "def existing_case():\n    pass\n");
    writeArtifact(repo, redKey(), fileReturn(redKey(), { commit_subject: "drop the placeholder, already covered", files_changed: ["tests/a.mjs"], already_covered: alreadyCovered, mutation: breaking("fixed") }));
    assertPasses(step(repo, "red", redKey()));
    repo.write("tests/b.mjs", "real test\n");
    writeArtifact(repo, redKey("t2"), fileReturn(redKey("t2"), { commit_subject: "cover t2", files_changed: ["tests/b.mjs"] }));
    assertPasses(step(repo, "red", redKey("t2")));
    repo.outcomes({ "tests/a.mjs::existing_case": 0, "tests/b.mjs::t2": 0 });
    repo.write("src.mjs", "fixed, and t2 too\n");
    writeArtifact(repo, greenKey("t2"), fileReturn(greenKey("t2"), { commit_subject: "make t2 pass", files_changed: ["src.mjs"] }));

    assertPasses(step(repo, "green", greenKey("t2")));
  });

  // Progress rule 2: where a covering test lives is the tree's fact, read through the one follower as a row's is. The orders
  // tests moved from tests/a.mjs to tests/orders.mjs in a commit: the covered test is still checked by its existing test, there.
  test("a later GREEN checks the covered test through its existing test where the tree moved it", () => {
    const repo = makeRepo({ rows: [row("t1"), row("t2", { test_file: "tests/b.mjs" })], outcomes: { "tests/a.mjs::existing_case": EXISTING_TESTS_THE_FIX, "tests/b.mjs::t2": 1 } });
    taskWrote(repo);
    repo.write("tests/a.mjs", "def existing_case():\n    pass\n");
    writeArtifact(repo, redKey(), fileReturn(redKey(), { commit_subject: "drop the placeholder, already covered", files_changed: ["tests/a.mjs"], already_covered: alreadyCovered, mutation: breaking("fixed") }));
    assertPasses(step(repo, "red", redKey()));
    repo.write("tests/b.mjs", "real test\n");
    writeArtifact(repo, redKey("t2"), fileReturn(redKey("t2"), { commit_subject: "cover t2", files_changed: ["tests/b.mjs"] }));
    assertPasses(step(repo, "red", redKey("t2")));
    git(repo.dir, "mv", "tests/a.mjs", "tests/orders.mjs");
    git(repo.dir, "commit", "-q", "-m", "refactor: name the orders tests' file for them");
    repo.outcomes({ "tests/orders.mjs::existing_case": 0, "tests/b.mjs::t2": 0 });
    repo.write("src.mjs", "fixed, and t2 too\n");
    writeArtifact(repo, greenKey("t2"), fileReturn(greenKey("t2"), { commit_subject: "make t2 pass", files_changed: ["src.mjs"] }));

    assertPasses(step(repo, "green", greenKey("t2")));
  });
});

// A step that says in ambiguity what blocks it, on two refused tries in a row, is no mistake a third try fixes: only
// another step or the human can clear it, so pb stops at once and says what blocks it.
describe("a step that names a blocker twice", IN_PARALLEL, () => {
  // RED refused for a test file it changed and did not list, each time saying why it cannot write the test as listed.
  const blockedRed = (repo, round, ambiguity) => {
    repo.write("tests/a.mjs", `real test ${round}\n`);
    writeArtifact(repo, redKey("t1", round), fileReturn(redKey("t1", round), { commit_subject: "cover the crash", files_changed: [], ambiguity }));
    return step(repo, "red", redKey("t1", round));
  };

  test("a refused try that names no blocker in between means the next blocker is a first one, and RED is refused as usual", () => {
    const repo = makeRepo();
    const seed = repo.head();
    blockedRed(repo, 1, "the test case needs a fixture the placeholders never made");
    blockedRed(repo, 2, "");

    const third = blockedRed(repo, 3, "still no fixture for this case");

    assertRefused(repo, seed, third, /^pb: tests\/a.mjs changed and is not listed/m);
    assert.equal(repo.ledger().stop, null);
  });

  test("a step of another test in between does not count: each test's blockers are its own", () => {
    const repo = makeRepo({ rows: [row("t1"), row("t2", { test_file: "tests/b.mjs" })] });
    const seed = repo.head();
    blockedRed(repo, 1, "the test case needs a fixture the placeholders never made");
    repo.write("tests/b.mjs", "real test\n");
    writeArtifact(repo, redKey("t2"), fileReturn(redKey("t2"), { files_changed: [], ambiguity: "t2 needs one too" }));
    step(repo, "red", redKey("t2"));

    const again = blockedRed(repo, 2, "still no fixture for this case");

    assertRefused(repo, seed, again, /^pb: tests\/a.mjs changed and is not listed/m);
    assert.equal(repo.ledger().stop, null);
  });
});

// Before the build stage ends, every test it closed runs again: a later step (a RED that rewrote a shared fixture, say)
// can have broken one. A failing test opens again for its GREEN, once per attempt; only a second red stops the run.
describe("pb tdd recheck: the tests already done run again before the build ends", IN_PARALLEL, () => {
  const closed = (id) => ({ selector: { runner_id: "fake", test_file: "tests/a.mjs", test_function: id }, red: { done: true }, green: { done: true } });
  // A covered record names the commit it passed on; "HEAD" stands for one in the branch.
  const coveredEntry = (id) => ({ selector: { runner_id: "fake", test_file: "tests/a.mjs", test_function: id }, red: { done: false }, covered: { done: true, sha: "HEAD" } });
  const recheckRepo = (outcomes, perTest) => makeRepo({ rows: [row("t0"), row("t1")], outcomes, ledger: { tests: { perTest } } });

  test("with every done test passing it reopens nothing and records the run", () => {
    const repo = recheckRepo({ "tests/a.mjs::t0": 0, "tests/a.mjs::t1": 0 }, { t0: closed("t0"), t1: closed("t1") });

    const done = assertPasses(pb(repo, "tdd", "recheck"));

    assert.deepEqual(done.reopened, []);
    assert.equal(repo.ledger().tests.recheck.passed, true);
  });

  test("a done test that fails opens again for its GREEN, keeping its RED, and the run goes on", () => {
    const repo = recheckRepo({ "tests/a.mjs::t0": 1, "tests/a.mjs::t1": 0 }, { t0: closed("t0"), t1: closed("t1") });

    const done = assertPasses(pb(repo, "tdd", "recheck"));

    assert.deepEqual(done.reopened, ["t0"]);
    assert.match(done.evidence, /test t0 \(t0 in tests\/a\.mjs\) failed with exit code 1/);
    const entry = repo.ledger().tests.perTest.t0;
    assert.equal(entry.red.done, true);
    assert.equal(entry.green, undefined, "its GREEN is open again");
    assert.equal(repo.ledger().tests.perTest.t1.green.done, true, "a passing test stays done");
    assert.equal(repo.ledger().stop, null);
  });

  test("a covered test that fails opens for a GREEN too: it stands on its passed run as its RED", () => {
    const repo = recheckRepo({ "tests/a.mjs::t0": 0, "tests/a.mjs::t1": 1 }, { t0: closed("t0"), t1: coveredEntry("t1") });

    assert.deepEqual(assertPasses(pb(repo, "tdd", "recheck")).reopened, ["t1"]);

    const entry = repo.ledger().tests.perTest.t1;
    assert.equal(entry.covered, undefined);
    assert.equal(entry.red.done, true);
    assert.equal(entry.green, undefined, "so pb tdd state lists it under red only, and the build runs its GREEN");
  });

  test("stage finish of the build runs that check first: a failing done test opens again instead of the stage finishing", () => {
    const repo = recheckRepo({ "tests/a.mjs::t0": 1, "tests/a.mjs::t1": 0 }, { t0: closed("t0"), t1: closed("t1") });

    const done = assertPasses(pb(repo, "stage", "finish"));

    assert.equal(done.finished, false);
    assert.deepEqual(done.reopened, ["t0"]);
    assert.equal(repo.ledger().stage.status, "active", "the build is still running");
    assert.equal(repo.ledger().stop, null);
  });

  test("pb tdd state asks for the check first when the safety net sent the build back for a red suite, and only once", () => {
    const sentBack = { sentBack: [{ from: "code-safety-net", to: STAGE, seq: 1 }] };
    const repo = makeRepo({ rows: [row("t0")], outcomes: { "tests/a.mjs::t0": 1 }, ledger: { ...sentBack, tests: { perTest: { t0: closed("t0") } } } });
    writeArtifact(repo, `code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1`, { pb_key: "code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1", ambiguity: "", notes: "", scenarios: [{ scenario_id: "s", description: "d", test_cases: [{ test_case_id: "c", description: "d" }] }], family_none_reason: "searched the callers; none share it" });

    assert.equal(assertPasses(pb(repo, "tdd", "state")).recheckFirst, true);
    assertPasses(pb(repo, "tdd", "recheck"));
    assert.equal(assertPasses(pb(repo, "tdd", "state")).recheckFirst, undefined, "the check ran at this attempt");
  });

  test("rechecks that stay red stop the run once they stall, naming the tests, and the stop names the one way on for a red suite", () => {
    const repo = recheckRepo({ "tests/a.mjs::t0": 1, "tests/a.mjs::t1": 0 }, { t0: closed("t0"), t1: closed("t1") });
    for (let n = 1; n < STALL_AFTER; n += 1) {
      assertPasses(pb(repo, "tdd", "recheck"));
      updateLedger(repo.ledgerPath, (ledger) => ({ ...ledger, tests: { ...ledger.tests, perTest: { ...ledger.tests.perTest, t0: closed("t0") } } }));
    }
    const seed = repo.head();

    assertRefused(repo, seed, pb(repo, "tdd", "recheck"), /the run stopped/);

    const { stop } = repo.ledger();
    assert.equal(stop.code, "tests-red");
    assert.match(stop.why, /tests already done fail/);
    assert.match(stop.detail, /t0/);
    assert.match(stop.options.join(" "), /keeping every test that passes/);
  });
});
