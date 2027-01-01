// Scenario: every test id pb works with runs under the runner that takes its file. Live (2026-12-22): a failing test
// handed to a task lived in a node:test file while test-config.json had only a pytest runner; its row named pytest, pb
// passed the .mjs to pytest (exit 4), never read RED, and the stage stopped. One case per source of test ids: a
// placeholder row, a handed failing test, and an existing test a RED names as already covering its test. Each file here
// is one no runner takes, so pb works out the runner at once (the end review lists it), and the test runs under it.
// Against the real pb CLI in a temp git repo; the added runner is the real node --test.
import "./isolated-tmpdir.mjs";
import { after, describe } from "node:test";
import { test } from "./test-parts.mjs";
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "./pb-in-process.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { runnerIdOfTestFile } from "../../shared-node/test-run.mjs";
import { pbJson } from "./pb-json.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const STAGE = "code-tdd";
const TESTS_KEY = `${STAGE}.create-test-placeholders.-.r1.a1`;
const RED_KEY = `${STAGE}.implement-tests.t1.r1.a1`;
const JS_FILE = "tests/js/b.test.mjs";
const PY_FILE = "tests/test_a.py";

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});
const makeDir = (prefix) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
};
const NO_HOME = makeDir("pb-no-home-");
const env = () => ({ ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", HOME: NO_HOME, XDG_CONFIG_HOME: NO_HOME });
const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: env(), stdio: ["ignore", "pipe", "pipe"] }).trim();

// The repo's one runner takes Python files only (as a pytest runner does), and exits 5 for anything else.
const PY_RUNNER = { name: "py", command: "node py.mjs", test_directory: "tests", file_pattern: "test_*.py", run_args: [], selector_template: ["{test_file}::{test_function}"] };
const PY_FAKE = `console.log("collected 0 items: " + process.argv.slice(2).join(" ")); process.exit(5);\n`;
// t1 fails until src.mjs holds "fixed"; existing_case passes while it holds "seed".
const JS_TESTS = `import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
test("t1", () => { assert.equal(readFileSync("src.mjs", "utf8"), "fixed\\n"); });
test("existing_case", () => { assert.equal(readFileSync("src.mjs", "utf8"), "seed\\n"); });
`;
const FAILING_BLOCK = `Failing tests (pb's own: the full suite fails on each, so a test case names each as its existing_test, and the build makes it pass):\n- \`${JS_FILE}::t1\``;

const row = (over) => ({ test_id: "t1", test_case_id: "c", scenario_id: "s", runner_id: "py", test_file: JS_FILE, test_function: "t1", ...over });

function makeRepo({ seedFiles = {}, task = "the change" }) {
  const dir = makeDir("pb-runner-family-");
  git(dir, "init", "-q", "-b", "feature");
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "user.email", "test@example.com");
  mkdirSync(join(dir, "tests", "js"), { recursive: true });
  const files = { "src.mjs": "seed\n", "py.mjs": PY_FAKE, ...seedFiles };
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "seed");
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "run", ".gitignore"), "*\n");
  const configText = JSON.stringify({ source_directory: ".", runners: { py: PY_RUNNER }, default_runner: "py" });
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), configText);
  const ledgerPath = join(taskDir, "ledger.json");
  writeLedger(ledgerPath, {
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType: "bug_fix",
    owner: { sessionId: null, lastSeen: null }, task, plan: { path: "", title: "" },
    configHash: createHash("sha256").update(configText).digest("hex"), policy: { mode: "", source: "" },
    stage: { name: STAGE, status: "active", runId: "wf_1", attempt: 1, startedAt: null },
    stages: [], gates: {}, tests: {}, commits: [], retries: {}, spend: { agents: 0, tokens: 0 }, stop: null, needsHuman: null,
  });
  return {
    dir,
    ledger: () => readLedger(ledgerPath),
    config: () => JSON.parse(readFileSync(join(dir, ".pairingbuddy", "test-config.json"), "utf8")),
    write: (name, text) => writeFileSync(join(dir, name), text),
    artifact: (key, content) => writeFileSync(join(taskDir, "artifacts", `${key}.json`), JSON.stringify({ pb_key: key, ambiguity: "", ...content })),
  };
}

function step(repo, name, key) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, "checkpoint", "--step", name, "--from", key], { cwd: repo.dir, encoding: "utf8", timeout: 30_000, env: env() });
  assert.equal(status, 0, `pb checkpoint --step ${name} succeeds: ${stderr}`);
  return pbJson(stdout);
}

const SOURCES = {
  "a placeholder row": {
    repo: () => makeRepo({}),
    placeholders: (repo) => {
      repo.write(JS_FILE, "// t1 placeholder\n");
      return { files_changed: [JS_FILE], tests: [row()] };
    },
    red: (repo) => {
      repo.write(JS_FILE, JS_TESTS);
      return { commit_subject: "cover the change", files_changed: [JS_FILE] };
    },
    ranUnder: (repo, done) => {
      assert.equal(done.committed, true);
      return repo.ledger().tests.perTest.t1.selector.runner_id;
    },
  },
  "a handed failing test": {
    repo: () => makeRepo({ seedFiles: { [JS_FILE]: JS_TESTS }, task: `the change\n\n${FAILING_BLOCK}` }),
    placeholders: () => ({ files_changed: [], tests: [row({ existing: true })] }),
    red: () => ({ files_changed: [] }),
    ranUnder: (repo) => {
      assert.equal(repo.ledger().tests.perTest.t1.red.passed, true, "RED read the failing test");
      return repo.ledger().tests.perTest.t1.selector.runner_id;
    },
  },
  "an existing test named as already covering": {
    repo: () => makeRepo({ seedFiles: { [JS_FILE]: JS_TESTS } }),
    placeholders: (repo) => {
      repo.write(PY_FILE, "def t1():\n    raise NotImplementedError\n");
      return { files_changed: [PY_FILE], tests: [row({ test_file: PY_FILE })] };
    },
    red: (repo) => {
      repo.write(PY_FILE, "\n");
      const mutation = { file: "src.mjs", diff: "--- a/src.mjs\n+++ b/src.mjs\n@@ -1 +1 @@\n-seed\n+broken\n" };
      return { commit_subject: "drop the placeholder", files_changed: [PY_FILE], already_covered: { existing_tests: [{ test_file: JS_FILE, test_function: "existing_case" }], reason: "existing_case checks it" }, mutation };
    },
    ranUnder: (repo, done) => {
      assert.equal(done.outcome, "covered", JSON.stringify(done));
      return runnerIdOfTestFile(repo.config(), JS_FILE);
    },
  },
};

describe("every test id runs under the runner that takes its file", { concurrency: 3 }, () => {
  for (const [name, source] of Object.entries(SOURCES)) {
    test(`${name} in a file no runner takes gets that runner from pb at once and runs under it`, () => {
      const repo = source.repo();
      repo.artifact(TESTS_KEY, { commit_subject: "add placeholders", ...source.placeholders(repo) });
      step(repo, "placeholders", TESTS_KEY);
      repo.artifact(RED_KEY, source.red(repo));

      const done = step(repo, "red", RED_KEY);

      const own = runnerIdOfTestFile(repo.config(), JS_FILE);
      assert.ok(own !== null && own !== "py", `pb added the runner that takes ${JS_FILE}: ${JSON.stringify(repo.config().runners)}`);
      assert.equal(source.ranUnder(repo, done), own);
      const changes = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "proposals.json"), "utf8")).proposals;
      assert.deepEqual(changes.map(({ key, status }) => [key, status]), [[`runners.${own}`, "applied"]], "the end review lists it");
    });
  }
});

// A config change stands: a runner pb would add under a key a config change already decided (removed by the human's
// accepted proposal, or added once and taken away since) is never applied again. The file it would have run holds up only
// its own tests (Progress rule 0), and which files need a runner is read from the tree (rule 2): once the file is gone,
// nothing names it. Live: a build stopped 12 times on a file a rework had already removed.
function removedRunner(repo) {
  const removed = { name: "tests-js", command: "node --test", test_directory: "tests/js", file_pattern: "*.mjs", run_args: [], selector_template: ["{test_file}"] };
  repo.write(".pairingbuddy/run/proposals.json", JSON.stringify({ proposals: [{ kind: "proposal", n: 1, file: "test-config.json", key: "runners.tests-js", old: removed, new: null, reason: "orders tests run under their own runner", status: "kept", by: "pb", at: "2026-12-31T10:00:00.000Z" }] }));
}
const ORDERS_ROW = row({ test_id: "t2", test_file: PY_FILE, test_function: "t2" });

test("a file no runner takes after an accepted removal sets aside only its tests, and the rest of the list stands", () => {
  const repo = makeRepo({});
  removedRunner(repo);
  repo.write(JS_FILE, "// t1 placeholder\n");
  repo.write(PY_FILE, "def t2():\n    raise NotImplementedError\n");
  repo.artifact(TESTS_KEY, { commit_subject: "add placeholders", files_changed: [JS_FILE, PY_FILE], tests: [row(), ORDERS_ROW] });

  const done = step(repo, "placeholders", TESTS_KEY);

  assert.equal(repo.config().runners["tests-js"], undefined, `the removal stands: ${JSON.stringify(repo.config().runners)}`);
  assert.deepEqual(done.setAside, ["t1"]);
  assert.equal(repo.ledger().stop, null);
});

test("a recorded test whose file is gone at HEAD is never demanded, and nothing names it", () => {
  const repo = makeRepo({});
  removedRunner(repo);
  const ledgerPath = join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
  writeLedger(ledgerPath, { ...readLedger(ledgerPath), tests: { perTest: { t1: { selector: { runner_id: "tests-js", test_file: JS_FILE, test_function: "t1" }, red: { done: true }, green: { done: true } } } } });
  repo.write(PY_FILE, "def t2():\n    raise NotImplementedError\n");
  repo.artifact(TESTS_KEY, { commit_subject: "add placeholders", files_changed: [PY_FILE], tests: [ORDERS_ROW] });

  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, "checkpoint", "--step", "placeholders", "--from", TESTS_KEY], { cwd: repo.dir, encoding: "utf8", timeout: 30_000, env: env() });

  assert.equal(status, 0, stderr);
  assert.doesNotMatch(`${stdout}${stderr}`, /b\.test\.mjs/);
  assert.equal(repo.ledger().stop, null);
});
