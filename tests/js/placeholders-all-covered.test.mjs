// A task whose every case existing tests already check has nothing for the build to write (live: a verification task
// whose behaviours an earlier task had tested, and a Mend whose resolution needed no new test). The placeholders step
// returned an empty list, pb refused it as selecting no tests three times, and the run stopped with "a step came back with
// nothing usable", on every retry. Now an empty list that names those tests in already_covered goes through on pb's own run
// of them: each becomes a row of the list, recorded covered by itself, so the build cycles nothing and goes on to its end.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const STAGE = "code-tdd";
const ATTEMPT = 1;
const KEY = `${STAGE}.create-test-placeholders.-.r1.a${ATTEMPT}`;
const ISOLATED_GIT = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

const dirs = [];
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});
const home = realpathSync(mkdtempSync(join(tmpdir(), "pb-no-home-")));
dirs.push(home);
const gitEnv = () => ({ ...process.env, ...ISOLATED_GIT, HOME: home, XDG_CONFIG_HOME: home });
const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: gitEnv(), stdio: ["ignore", "pipe", "pipe"] }).trim();

// The test command: exits with the code .git/outcomes.json holds for its selector, or 5 (no tests) when it names nothing.
// Given a bare file it runs every test of that file, as a real runner does.
const FAKE_TESTS = `
import { readFileSync } from "node:fs";
const argv = process.argv.slice(2);
const outcomes = JSON.parse(readFileSync(".git/outcomes.json", "utf8"));
const inFile = (one) => Object.entries(outcomes).filter(([name]) => name.startsWith(one + "::")).map(([, code]) => code);
const codes = argv.map((one) => (Object.hasOwn(outcomes, one) ? outcomes[one] : inFile(one).find((code) => code !== 0) ?? (inFile(one).length > 0 ? 0 : 5)));
for (const one of argv) console.log((outcomes[one] === 0 ? "ok " : "FAILED ") + one);
process.exit(argv.length === 0 ? 5 : codes.find((code) => code !== 0) ?? 0);
`;

const configText = JSON.stringify({ source_directory: ".", runners: { fake: { name: "fake", command: "node fake.mjs", test_directory: "tests", file_pattern: "*.mjs", run_args: [], selector_template: ["{test_file}::{test_function}"] } }, default_runner: "fake" });

function makeRepo(outcomes) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pb-all-covered-")));
  dirs.push(dir);
  git(dir, "init", "-q", "-b", "feature");
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "user.email", "test@example.com");
  mkdirSync(join(dir, "tests"));
  writeFileSync(join(dir, "tests", "a.mjs"), 'test("totals add up", () => {});\ntest("names are trimmed", () => {});\n');
  writeFileSync(join(dir, "fake.mjs"), FAKE_TESTS);
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "seed");
  writeFileSync(join(dir, ".git", "outcomes.json"), JSON.stringify(outcomes));
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "run", ".gitignore"), "*\n");
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), configText);
  const ledgerPath = join(taskDir, "ledger.json");
  writeLedger(ledgerPath, {
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType: "new_feature",
    owner: { sessionId: null, lastSeen: null }, task: "Task 9: verify the slice end to end", plan: { path: "", title: "" },
    configHash: createHash("sha256").update(configText).digest("hex"), policy: { mode: "", source: "" },
    stage: { name: STAGE, status: "active", runId: "wf_1", attempt: ATTEMPT, startedAt: null },
    stages: [], gates: {}, tests: {}, commits: [], retries: {}, spend: { agents: 0, tokens: 0 }, stop: null, needsHuman: null,
  });
  return { dir, taskDir, ledger: () => readLedger(ledgerPath), head: () => git(dir, "rev-parse", "HEAD") };
}

const EXISTING = [
  { test_file: "tests/a.mjs", test_function: "totals add up" },
  { test_file: "tests/a.mjs", test_function: "names are trimmed" },
];
const writeReturn = (repo, over) => writeFileSync(join(repo.taskDir, "artifacts", `${KEY}.json`), JSON.stringify({ pb_key: KEY, ambiguity: "", notes: "", commit_subject: "", files_changed: [], tests: [], ...over }));
const checkpoint = (repo) => spawnSync(process.execPath, [CLI, "checkpoint", "--step", "placeholders", "--from", KEY], { cwd: repo.dir, encoding: "utf8", timeout: 30_000, env: gitEnv() });
const ALL_PASS = { "tests/a.mjs::totals add up": 0, "tests/a.mjs::names are trimmed": 0 };

test("an empty list naming the existing tests that cover every case goes through on pb's run of them", () => {
  const repo = makeRepo(ALL_PASS);
  const seed = repo.head();
  writeReturn(repo, { already_covered: { existing_tests: EXISTING, reason: "every case of the task already has a passing test" } });

  const done = checkpoint(repo);

  assert.equal(done.status, 0, done.stderr + done.stdout);
  assert.equal(repo.head(), seed, "nothing to commit");
  const listed = JSON.parse(readFileSync(join(repo.taskDir, "artifacts", `${KEY}.json`), "utf8")).tests;
  assert.deepEqual(listed.map(({ test_function: name }) => name), EXISTING.map(({ test_function: name }) => name), "each existing test is a row of the list");
  const perTest = repo.ledger().tests.perTest;
  for (const row of listed) {
    assert.equal(perTest[row.test_id]?.covered?.done, true, `${row.test_id} is covered`);
    assert.deepEqual(perTest[row.test_id].covered.existing, [{ test_file: row.test_file, test_function: row.test_function }]);
  }
});

test("with every case covered, the build has nothing to rebuild and its stage finishes", () => {
  const repo = makeRepo(ALL_PASS);
  writeReturn(repo, { already_covered: { existing_tests: EXISTING, reason: "every case of the task already has a passing test" } });
  assert.equal(checkpoint(repo).status, 0);
  const coverage = `${STAGE}.verify-test-coverage.-.r1.a${ATTEMPT}`;
  writeFileSync(join(repo.taskDir, "artifacts", `${coverage}.json`), JSON.stringify({ pb_key: coverage, ambiguity: "", status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] }));

  const finished = spawnSync(process.execPath, [CLI, "stage", "finish"], { cwd: repo.dir, encoding: "utf8", timeout: 60_000, env: gitEnv() });

  assert.equal(finished.status, 0, finished.stderr + finished.stdout);
  const out = JSON.parse(finished.stdout);
  assert.equal(out.reopened, undefined, finished.stdout);
  assert.equal(out.rebuild, undefined, finished.stdout);
  assert.equal(out.finished, true, finished.stdout);
});

test("an empty list that names no existing test is refused, and says how to name them", () => {
  const repo = makeRepo(ALL_PASS);
  writeReturn(repo);

  const refused = checkpoint(repo);

  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /selects no tests[\s\S]*already_covered/);
});

test("an empty list whose named tests do not pass is refused, naming the failing one", () => {
  const repo = makeRepo({ ...ALL_PASS, "tests/a.mjs::names are trimmed": 1 });
  writeReturn(repo, { already_covered: { existing_tests: EXISTING, reason: "every case of the task already has a passing test" } });

  const refused = checkpoint(repo);

  assert.equal(refused.status, 1, refused.stdout);
  assert.match(refused.stderr, /names are trimmed/);
  assert.equal(repo.ledger().tests.perTest?.["covered-2"]?.covered, undefined, "nothing is recorded covered");
});
