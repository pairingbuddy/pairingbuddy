// Scenario: checkpoint-fix-step. pb checkpoint --step fix --from <stage>.fix.g1.r2.a1. Every test drives the real CLI
// as a subprocess in a temp git repo with an active safety-net stage ledger and a fake test runner.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const STAGE = "code-safety-net";
const ATTEMPT = 1;
const FIX_KEY = `${STAGE}.fix.g1.r2.a${ATTEMPT}`;
const ISOLATED_GIT = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const CONFIG = { source_directory: ".", runners: { fake: { name: "fake", command: "node fake.mjs", test_directory: "tests", file_pattern: "*.mjs", run_args: [] } }, default_runner: "fake" };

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

// A repo on the unprotected branch `feature` holding a seed commit and an active safety-net stage ledger. The fake
// runner passes. `changes` maps a path to its new content: those files are left uncommitted, as a fix agent leaves them,
// and the fix artifact lists them in files_changed.
function makeRepo({ changes = { "src.mjs": "fixed code\n" }, ambiguity = "", noChangeReason, runnerPasses = true, runner = {} } = {}) {
  const dir = makeDir("pb-fix-checkpoint-");
  git(dir, "init", "-q", "-b", "feature");
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "user.email", "test@example.com");
  mkdirSync(join(dir, "tests"));
  writeFileSync(join(dir, "src.mjs"), "original code\n");
  writeFileSync(join(dir, "tests", "a.mjs"), "original test\n");
  writeFileSync(join(dir, "fake.mjs"), runnerPasses ? "// a passing runner\n" : "console.log(\"FAIL tests/a.mjs\");\nprocess.exit(1);\n");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "seed");
  const seed = git(dir, "rev-parse", "HEAD");

  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "run", ".gitignore"), "*\n");
  const configText = JSON.stringify({ ...CONFIG, runners: { fake: { ...CONFIG.runners.fake, ...runner } } });
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), configText);
  const ledgerPath = join(taskDir, "ledger.json");
  writeLedger(ledgerPath, {
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType: "new_feature",
    owner: { sessionId: null, lastSeen: null }, task: "Task 84", plan: { path: "", title: "" },
    configHash: createHash("sha256").update(configText).digest("hex"), policy: { mode: "", source: "" },
    stage: { name: STAGE, status: "active", runId: "wf_1", attempt: ATTEMPT, startedAt: null },
    stages: [], gates: {}, tests: { perTest: {} }, commits: [], retries: {}, spend: { agents: 0, tokens: 0 }, stop: null, needsHuman: null, checkpoints: [],
  });
  for (const [path, content] of Object.entries(changes)) writeFileSync(join(dir, path), content);
  writeFileSync(join(taskDir, "artifacts", `${FIX_KEY}.json`), JSON.stringify({ pb_key: FIX_KEY, ambiguity, ...(noChangeReason === undefined ? {} : { no_change_reason: noChangeReason }), commit_subject: "remove the duplicated helper", files_changed: Object.keys(changes) }));
  return {
    dir, seed, ledgerPath,
    ledger: () => readLedger(ledgerPath),
    head: () => git(dir, "rev-parse", "HEAD"),
    message: () => git(dir, "log", "-1", "--format=%B"),
  };
}

function pb(repo, ...args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], { cwd: repo.dir, encoding: "utf8", timeout: 30_000, env: gitEnv() });
  return { code: status, stdout, stderr };
}

const checkpointFix = (repo, key = FIX_KEY) => pb(repo, "checkpoint", "--step", "fix", "--from", key);

// Test case: fix-commits-production-change-as-refactor
test("With the full suite passing, a production change is committed as refactor and a step-fix checkpoint is recorded", () => {
  const repo = makeRepo();

  const result = checkpointFix(repo);

  assert.equal(result.code, 0, `exits 0, stderr: ${result.stderr}`);
  assert.equal(JSON.parse(result.stdout).committed, true, "the fix is committed");
  assert.match(repo.message(), /^refactor: /, "a production change is committed as refactor");
  const record = repo.ledger().checkpoints.find((c) => c.step === "fix" && c.key === FIX_KEY);
  assert.equal(record?.committed, true, "a committed step-fix checkpoint is recorded for the fix key");
  assert.equal(record?.sha, repo.head(), "the checkpoint holds the new HEAD");
  assert.ok(repo.ledger().commits.includes(record?.sha), "the commit is listed in ledger.commits");
});

// Test case: fix-commits-test-only-change-as-test
test("A change only inside a runner test_directory is committed as type test", () => {
  const repo = makeRepo({ changes: { "tests/a.mjs": "fixed test\n" } });

  const result = checkpointFix(repo);

  assert.equal(result.code, 0, `exits 0, stderr: ${result.stderr}`);
  assert.equal(JSON.parse(result.stdout).committed, true, "the fix is committed");
  assert.match(repo.message(), /^test: /, "a change inside the runner test_directory is committed as test");
});

// Test case: fix-writes-diff-to-run-fix-diff
test("After the commit the commit's diff is written to .pairingbuddy/run/fix.diff, overwriting an earlier one", () => {
  const repo = makeRepo();
  const diffPath = join(repo.dir, ".pairingbuddy", "run", "fix.diff");
  writeFileSync(diffPath, "STALE DIFF FROM AN EARLIER FIX\n");

  const result = checkpointFix(repo);

  assert.equal(result.code, 0, `exits 0, stderr: ${result.stderr}`);
  const written = readFileSync(diffPath, "utf8");
  assert.ok(!written.includes("STALE DIFF"), "the earlier diff is overwritten");
  assert.equal(written.trim(), git(repo.dir, "show", "--format=", repo.head()), "fix.diff holds the commit's diff");
  assert.match(written, /\+fixed code/, "the diff holds the added line");
});

// Test case: fix-red-suite-refuses-and-allows-rollback
test("A failing suite refuses with 'the tests failed', records tests.checkpoint passed false, and pb rollback --from the fix key then succeeds as kind red", () => {
  const repo = makeRepo({ runnerPasses: false });
  const headBefore = repo.head();

  const result = checkpointFix(repo);

  assert.equal(result.code, 1, `exits 1, stderr: ${result.stderr}`);
  assert.match(result.stderr, /the tests failed, so nothing was committed/, "the refusal says the tests failed");
  assert.equal(repo.head(), headBefore, "HEAD is unchanged");
  assert.equal(repo.ledger().tests.checkpoint.passed, false, "the ledger records the checkpoint run as failed");

  const rolled = pb(repo, "rollback", "--from", FIX_KEY);

  assert.equal(rolled.code, 0, `rollback exits 0, stderr: ${rolled.stderr}`);
  const entries = repo.ledger().fixes?.rollbacks;
  assert.ok(Array.isArray(entries) && entries.length > 0, "a rollback entry is recorded");
  assert.equal(entries.at(-1).kind, "red", "the rollback is recorded as kind red");
  assert.equal(readFileSync(join(repo.dir, "src.mjs"), "utf8"), "original code\n", "the fix's file is back to its HEAD content");
});

// Test case: fix-with-no-change-stops-run
// The fixer's own miss: refused as its return, so the fix loop rolls it back and tries again (2026-12-02, the stop family).
test("A fix that changed nothing and gave no ambiguity is refused as its return, and nothing stops", () => {
  const repo = makeRepo({ changes: {}, ambiguity: "" });
  const headBefore = repo.head();

  const result = checkpointFix(repo);

  assert.equal(result.code, 1, `exits 1, stderr: ${result.stderr}`);
  assert.equal(repo.head(), headBefore, "no commit is made");
  assert.equal(repo.ledger().stop, null, "nothing stops");
  assert.match(result.stderr, /^pb: the fix's return was refused, so nothing was committed: .*changed nothing/m, "the fix loop reads it as a refused return");
});

// Test case: fix-with-no-change-and-a-reason-commits-nothing
test("A fix that changed nothing and says why in no_change_reason commits nothing and raises no stop, with no ambiguity", () => {
  const repo = makeRepo({ changes: {}, ambiguity: "", noChangeReason: "an earlier fix group already removed the unused import" });
  const headBefore = repo.head();

  const result = checkpointFix(repo);

  assert.equal(result.code, 0, `exits 0, stderr: ${result.stderr}`);
  assert.equal(JSON.parse(result.stdout).committed, false, "nothing is committed");
  assert.equal(repo.head(), headBefore, "HEAD is unchanged");
  assert.equal(repo.ledger().stop, null, "no stop is recorded");
});

// Test case: gate-allows-checkpoint-fix-runner-form
test("The gate auto-allows the exact runner form `checkpoint --step fix --from <fix key>`", () => {
  const repo = makeRepo();
  const payloads = join(ROOT, "tests", "probes", "fixtures", "payloads");
  const base = JSON.parse(readFileSync(join(payloads, "pretooluse-workflow-agent-bash.json"), "utf8"));
  const gate = (command) => {
    const payload = { ...base, agent_type: "pairingbuddy:runner", cwd: repo.dir, permission_mode: "default", tool_name: "Bash", tool_input: { command, description: "run it" } };
    const { status, stdout, stderr } = spawnSync(process.execPath, [join(ROOT, "hooks", "gate-boot.mjs")], { cwd: repo.dir, encoding: "utf8", input: JSON.stringify(payload), env: { ...process.env, CLAUDE_PLUGIN_ROOT: ROOT }, timeout: 30_000 });
    assert.equal(status, 0, `the gate hook exits 0, stderr: ${stderr}`);
    return stdout === "" ? "none" : JSON.parse(stdout).hookSpecificOutput.permissionDecision;
  };

  const fixForm = gate(`node ${CLI} checkpoint --step fix --from ${FIX_KEY}`);
  const nonFixKey = gate(`node ${CLI} checkpoint --step fix --from ${STAGE}.refactor-code.g1.r2.a${ATTEMPT}`);

  assert.equal(fixForm, "allow", "the fix runner form is auto-allowed");
  assert.notEqual(nonFixKey, "allow", "the same step with a non-fix key is not auto-allowed");
});

// Test case: docs-no-change-needs-no-test-config
test("A docs checkpoint that changed nothing succeeds without reading the test config, even when it is missing", () => {
  const repo = makeRepo({ changes: {} });
  const docsKey = `${STAGE}.update-documentation.-.r1.a${ATTEMPT}`;
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "artifacts", `${docsKey}.json`), JSON.stringify({ pb_key: docsKey, ambiguity: "", commit_subject: "note a", files_changed: [] }));
  rmSync(join(repo.dir, ".pairingbuddy", "test-config.json"));
  const headBefore = repo.head();

  const result = pb(repo, "checkpoint", "--step", "docs", "--from", docsKey);

  assert.equal(result.code, 0, `exits 0, stderr: ${result.stderr}`);
  assert.equal(JSON.parse(result.stdout).committed, false, "nothing is committed");
  assert.equal(repo.head(), headBefore, "HEAD is unchanged");
  assert.equal(repo.ledger().stop, null, "no stop is recorded");
});
// Test case: docs-no-change-ignores-changed-test-config
test("A docs checkpoint that changed nothing succeeds when the test config no longer matches the ledger's hash", () => {
  const repo = makeRepo({ changes: {} });
  const docsKey = `${STAGE}.update-documentation.-.r1.a${ATTEMPT}`;
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "artifacts", `${docsKey}.json`), JSON.stringify({ pb_key: docsKey, ambiguity: "", commit_subject: "note a", files_changed: [] }));
  writeFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"), JSON.stringify({ ...CONFIG, default_runner: "changed" }));

  const result = pb(repo, "checkpoint", "--step", "docs", "--from", docsKey);

  assert.equal(result.code, 0, `exits 0, stderr: ${result.stderr}`);
  assert.equal(JSON.parse(result.stdout).committed, false, "nothing is committed");
  assert.equal(repo.ledger().stop, null, "no stop is recorded");
});

// A fix the repo's commit hook refuses is the fixer's mistake, like a red suite: the run goes on, the fix stays for its rollback.
function failingHook(repo, script) {
  const hooks = join(repo.dir, ".git", "hooks");
  mkdirSync(hooks, { recursive: true });
  writeFileSync(join(hooks, "pre-commit"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
}

// Test case: fix-refused-by-commit-hook-does-not-stop
test("A fix the commit hook refuses commits nothing and does not stop the run: pb names the hook's output, and nothing stays staged", () => {
  const repo = makeRepo();
  failingHook(repo, "echo 'E501 line too long (101 > 100)' >&2\nexit 1");

  const result = checkpointFix(repo);

  assert.notEqual(result.code, 0, "the checkpoint is refused");
  assert.match(result.stderr, /^pb: the commit hook refused the fix, so nothing was committed/m);
  assert.match(result.stderr, /E501 line too long/);
  assert.equal(repo.ledger().stop, null, "the run goes on");
  assert.equal(repo.head(), repo.seed, "nothing was committed");
  assert.equal(git(repo.dir, "diff", "--cached", "--name-only"), "", "nothing stays staged");
  assert.equal(readFileSync(join(repo.dir, "src.mjs"), "utf8"), "fixed code\n", "the fix stays in the tree for its rollback");
});

// Test case: fix-refused-by-commit-hook-rolls-back-as-an-undone-attempt
test("pb rollback undoes a fix the commit hook refused, counts it as an undone attempt, and its note is the hook's output", () => {
  const repo = makeRepo();
  failingHook(repo, "echo 'E501 line too long (101 > 100)' >&2\nexit 1");
  checkpointFix(repo);

  const result = pb(repo, "rollback", "--from", FIX_KEY);

  assert.equal(result.code, 0, `exits 0, stderr: ${result.stderr}`);
  const relayed = JSON.parse(result.stdout);
  assert.equal(relayed.failedAttempts, 1, "it counts toward the attempt cap");
  assert.match(relayed.note, /commit hook refused/);
  assert.match(relayed.note, /E501 line too long/);
  assert.equal(readFileSync(join(repo.dir, "src.mjs"), "utf8"), "original code\n", "the tree is back to HEAD");
  assert.equal(git(repo.dir, "status", "--porcelain", "--untracked-files=no"), "", "nothing staged or changed is left");
  assert.equal(repo.ledger().fixes.rollbacks.at(-1).kind, "hook");
});

// A return pb cannot commit from (an empty subject) is the fixer's mistake too: refused with a line the fix loop knows, so
// the fix is rolled back and retried with pb's words, never a stop on the first try.
function emptySubject(repo) {
  const path = join(repo.dir, ".pairingbuddy", "run", "task", "artifacts", `${FIX_KEY}.json`);
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), commit_subject: "" }));
}

// Test case: fix-return-refused-does-not-stop
test("fix-return-refused-does-not-stop", () => {
  const repo = makeRepo();
  emptySubject(repo);

  const result = checkpointFix(repo);

  assert.notEqual(result.code, 0, "the checkpoint is refused");
  assert.match(result.stderr, /^pb: the fix's return was refused, so nothing was committed: the commit subject \(commit_subject\) is empty: write one line that says what this change does/m);
  assert.equal(repo.ledger().stop, null, "the run goes on");
  assert.equal(repo.head(), repo.seed, "nothing was committed");
  assert.equal(git(repo.dir, "diff", "--cached", "--name-only"), "", "nothing stays staged");
});

// Test case: fix-return-refused-rolls-back-with-pbs-words
test("fix-return-refused-rolls-back-with-pbs-words", () => {
  const repo = makeRepo();
  emptySubject(repo);
  checkpointFix(repo);

  const result = pb(repo, "rollback", "--from", FIX_KEY);

  assert.equal(result.code, 0, `exits 0, stderr: ${result.stderr}`);
  const relayed = JSON.parse(result.stdout);
  assert.equal(relayed.failedAttempts, 1, "it counts toward the attempt cap");
  assert.match(relayed.note, /^pb refused the fix's return:\nthe commit subject \(commit_subject\) is empty/);
  assert.equal(readFileSync(join(repo.dir, "src.mjs"), "utf8"), "original code\n", "the tree is back to HEAD");
});

// Live (2026-12-27): a fix was set aside twice "because nothing could judge it", while pb's own refusal said exactly why
// (more new code than a fix takes). Every rollback keeps its reason: a fix the fix loop sets aside unjudged after pb
// refused its checkpoint keeps pb's words in its note, for the next try and the human.
test("a fix set aside unjudged after pb refused its checkpoint keeps pb's refusal as its note", () => {
  const added = Array.from({ length: 14 }, (_, i) => `out.push("section ${i}");`).join("\n");
  const repo = makeRepo({ changes: { "src.mjs": `original code\n${added}\n` } });
  const refused = checkpointFix(repo);
  assert.match(refused.stderr, /^pb: the fix adds new behaviour with no failing test first/m);

  const result = pb(repo, "rollback", "--unjudged", "--from", FIX_KEY);

  assert.equal(result.code, 0, `exits 0, stderr: ${result.stderr}`);
  const { note } = JSON.parse(result.stdout);
  assert.match(note, /pb refused the fix's checkpoint: the fix adds new behaviour with no failing test first: 14 new lines of code in src\.mjs/);
  const notes = readFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "notes", `${STAGE}.md`), "utf8");
  assert.match(notes, /the fix adds new behaviour with no failing test first/);
});

// A fix is judged on its first test run. A runner that runs the command again after a red one (a cheap model did) must
// not turn the red fix into a commit: the second run repeats the red verdict, so the fix loop still rolls it back.
// Test case: fix-red-once-stays-red
test("fix-red-once-stays-red", () => {
  const repo = makeRepo({ runnerPasses: false });
  checkpointFix(repo);
  writeFileSync(join(repo.dir, "fake.mjs"), "// a passing runner\n");

  const again = checkpointFix(repo);

  assert.notEqual(again.code, 0, "the second run is refused");
  assert.match(again.stderr, /^pb: the tests failed, so nothing was committed/m);
  assert.equal(repo.head(), repo.seed, "nothing was committed");
});

// A fix runs the test files its change reaches, never the whole suite (human, 2026-12-17): src.mjs reaches tests/src.mjs
// by name, and tests/other.mjs, which nothing reaches, does not run.
test("fix-runs-only-the-tests-its-change-reaches", () => {
  const repo = makeRepo();
  writeFileSync(join(repo.dir, "fake.mjs"), `import { appendFileSync } from "node:fs";\nappendFileSync(".git/argv.log", JSON.stringify(process.argv.slice(2)) + "\\n");\n`);
  writeFileSync(join(repo.dir, "tests", "src.mjs"), "test of src\n");
  writeFileSync(join(repo.dir, "tests", "other.mjs"), "test of other\n");
  git(repo.dir, "add", "fake.mjs", "tests");
  git(repo.dir, "commit", "-q", "-m", "tests");

  const result = checkpointFix(repo);

  assert.equal(result.code, 0, `exits 0, stderr: ${result.stderr}`);
  assert.deepEqual(readFileSync(join(repo.dir, ".git", "argv.log"), "utf8").trim().split("\n").map((line) => JSON.parse(line)), [["tests/src.mjs"]]);
  assert.deepEqual(repo.ledger().tests.checkpoint.narrow.files, ["tests/src.mjs"]);
});

// Live (2026-12-27): a fix that touched a file whose tests need the full tier was rolled back every time: its checkpoint
// ran their file without full_env, they skipped, and "ran no test" is no pass. Every run of a test pb makes takes the
// environment RED and GREEN take: a file full_test_files names runs under full_env after the full setup, and any other
// file whose run ran no test runs again there.
// The fake runner runs its tests only under NEEDS_SERVICE with the service the setup starts; else it runs none.
const SERVICE_RUNNER = `import { appendFileSync, existsSync } from "node:fs";\nappendFileSync(".git/argv.log", JSON.stringify([process.env.NEEDS_SERVICE ?? "", ...process.argv.slice(2)]) + "\\n");\nconsole.log(process.env.NEEDS_SERVICE && existsSync(".git/service-up") ? "ran 1 test" : "no tests ran");\n`;
const SERVICE_SETUP = 'import { appendFileSync, writeFileSync } from "node:fs";\nappendFileSync(".git/setups", "1\\n");\nwriteFileSync(".git/service-up", "1");\n';
function serviceRepo(runner) {
  const repo = makeRepo({ runner: { full_env: { NEEDS_SERVICE: "1" }, full_setup_commands: ["node .git/setup.mjs"], ...runner } });
  writeFileSync(join(repo.dir, "fake.mjs"), SERVICE_RUNNER);
  writeFileSync(join(repo.dir, ".git", "setup.mjs"), SERVICE_SETUP);
  writeFileSync(join(repo.dir, "tests", "src.mjs"), "test of src\n");
  git(repo.dir, "add", "fake.mjs", "tests");
  git(repo.dir, "commit", "-q", "-m", "tests");
  return repo;
}
const runsOf = (repo) => readFileSync(join(repo.dir, ".git", "argv.log"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
const setupsOf = (repo) => readFileSync(join(repo.dir, ".git", "setups"), "utf8").trim().split("\n").length;

test("a fix whose related test file full_test_files names runs it under full_env after the full setup, and commits", () => {
  const repo = serviceRepo({ full_test_files: ["tests/src.mjs"] });

  const result = checkpointFix(repo);

  assert.equal(result.code, 0, `exits 0, stderr: ${result.stderr}`);
  assert.deepEqual(runsOf(repo), [["1", "tests/src.mjs"]], "one run, under full_env: no skipped run first");
  assert.equal(setupsOf(repo), 1);
});

test("a fix whose related test file ran no test runs it again under full_env after the full setup, and commits", () => {
  const repo = serviceRepo({});

  const result = checkpointFix(repo);

  assert.equal(result.code, 0, `exits 0, stderr: ${result.stderr}`);
  assert.deepEqual(runsOf(repo), [["", "tests/src.mjs"], ["1", "tests/src.mjs"]]);
  assert.equal(setupsOf(repo), 1);
});

test("a related full-tier file whose full setup fails is left to the end's full suite, with the setup's error, and the fix commits", () => {
  const repo = serviceRepo({ full_test_files: ["tests/src.mjs"], full_setup_commands: ["node -e process.exit(3)"] });

  const result = checkpointFix(repo);

  assert.equal(result.code, 0, `exits 0, stderr: ${result.stderr}`);
  const { notes } = repo.ledger().tests.checkpoint.narrow;
  assert.ok(notes.some((note) => /tests\/src\.mjs/.test(note) && /full suite at the task's end/.test(note) && /node -e process\.exit\(3\) failed/.test(note)), JSON.stringify(notes));
});

// pb selects each test of the build by the name its list records. A review fix that renames a misnamed test declares it in
// `renamed`, and the list follows: the test keeps its id and runs by its new name from then on. An undeclared rename of a
// listed test would select nothing later, so it is refused with what to declare.
const TESTS_KEY = `code-tdd.create-test-placeholders.-.r1.a${ATTEMPT}`;

function withListedTest(repo) {
  writeFileSync(join(repo.dir, "tests", "a.mjs"), 'test("totals round up", () => {});\n');
  git(repo.dir, "add", "tests/a.mjs");
  git(repo.dir, "commit", "-q", "-m", "the build's test");
  const artifacts = join(repo.dir, ".pairingbuddy", "run", "task", "artifacts");
  const row = { test_id: "t1", test_file: "tests/a.mjs", test_function: "totals round up", runner_id: "fake" };
  writeFileSync(join(artifacts, `${TESTS_KEY}.json`), JSON.stringify({ pb_key: TESTS_KEY, tests: [row] }));
  writeLedger(repo.ledgerPath, { ...repo.ledger(), stages: [{ name: "code-tdd", status: "done", attempt: ATTEMPT }] });
  writeFileSync(join(repo.dir, "tests", "a.mjs"), 'test("totals round half to even", () => {});\n');
  return repo.head();
}

function renameFix(repo, renamed) {
  const artifact = join(repo.dir, ".pairingbuddy", "run", "task", "artifacts", `${FIX_KEY}.json`);
  writeFileSync(artifact, JSON.stringify({ pb_key: FIX_KEY, ambiguity: "", commit_subject: "name the test for what it checks", files_changed: ["tests/a.mjs"], ...(renamed === undefined ? {} : { renamed }) }));
}

test("a declared rename of a listed test commits, and the list follows it", () => {
  const repo = makeRepo({ changes: {} });
  withListedTest(repo);
  renameFix(repo, [{ test_file: "tests/a.mjs", from: "totals round up", to: "totals round half to even" }]);

  const result = checkpointFix(repo);

  assert.equal(result.code, 0, `exits 0, stderr: ${result.stderr}`);
  assert.equal(JSON.parse(result.stdout).committed, true, "the rename is committed");
  assert.deepEqual(repo.ledger().tests.renamed, { t1: [{ test_function: "totals round half to even", test_file: "tests/a.mjs" }] }, "the ledger keeps the rename, so every read of the list selects the new name");
});

test("an undeclared rename of a listed test is refused, and the refusal says to declare it", () => {
  const repo = makeRepo({ changes: {} });
  const before = withListedTest(repo);
  renameFix(repo);

  const result = checkpointFix(repo);

  assert.equal(result.code, 1, `a refusal exits 1, stdout ${result.stdout}`);
  assert.match(result.stderr, /totals round up/);
  assert.match(result.stderr, /declare it in `renamed`/);
  assert.equal(repo.head(), before, "nothing was committed");
  assert.equal(repo.ledger().tests.renamed, undefined);
});

test("a declared rename the file does not hold is refused", () => {
  const repo = makeRepo({ changes: {} });
  const before = withListedTest(repo);
  renameFix(repo, [{ test_file: "tests/a.mjs", from: "totals round up", to: "totals round down" }]);

  const result = checkpointFix(repo);

  assert.equal(result.code, 1, `a refusal exits 1, stdout ${result.stdout}`);
  assert.match(result.stderr, /totals round down/);
  assert.equal(repo.head(), before, "nothing was committed");
  assert.equal(repo.ledger().tests.renamed, undefined);
});
