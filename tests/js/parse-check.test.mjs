// Scenario: the placeholders step wrote new tests after the closing `});` of a describe block, which left a stray `});`,
// and pb committed a test file that does not parse. pb now checks that every test file a test step changed parses before
// it commits: by the runner's own parse_command when test-config gives one, else by a bracket check that skips strings,
// comments, template literals and regex literals (JS and TS) or strings and comments (Python). A file the check could not
// judge before the step is not judged after it. Pure rules first, then one wiring test of a refused placeholders step.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { bracketProblem, parseKindOf, parseProblem, parseRefusalText } from "../../shared-node/parse-check.mjs";
import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { parsePlans } from "../../shared-node/test-run.mjs";

// ---------- pure rules ----------

const GOOD_JS = `import { describe, it, expect } from "vitest";

describe("add", () => {
  it("adds", () => {
    expect(add(1, 2)).toBe(3);
  });
  it("keeps brackets in strings and comments", () => {
    const text = "a ) b } c ]"; // a ) stray in a comment
    const other = 'it\\'s ( fine';
    /* a { block } comment ( */
    const shown = \`total: \${sum([1, 2].map((n) => ({ n })))} ) }\`;
    const pattern = /\\(x[)\\]]+/g;
    expect(10 / 2 / 1).toBe(5);
  });
});
`;

// The live case: new placeholders after the describe block's closing `});`, then one more `});`.
const STRAY_JS = `describe("add", () => {
  it("adds", () => {
    expect(add(1, 2)).toBe(3);
  });
});
  it.todo("adds negatives", () => {
  });
});
`;

const GOOD_PY = `import pytest


def test_add():
    assert add(1, 2) == 3  # a ) in a comment


def test_text():
    text = """a ) b
    } c ]"""
    other = f"{len([1, 2])} ) {{"
    assert text and other and 'it\\'s (' and r"\\("
`;

const BROKEN_PY = `def test_add():
    assert add(1, (2) == 3


def test_sub():
    assert sub(3, 1) == 2
`;

test("a JS test file whose brackets close in order is good, whatever its strings, comments, templates and regexes hold", () => {
  assert.equal(bracketProblem(GOOD_JS, "js"), null);
});

test("a stray closer after a describe block is caught at its line", () => {
  assert.deepEqual(bracketProblem(STRAY_JS, "js"), { line: 8, message: "`}` closes nothing: a stray closer" });
});

test("a closer of the wrong kind, and an opener never closed, are caught at their lines", () => {
  assert.deepEqual(bracketProblem("it('a', () => {\n  run(1];\n});\n", "js"), { line: 2, message: "`]` closes the `(` opened at line 2" });
  assert.deepEqual(bracketProblem("describe('a', () => {\n  it('b', () => {});\n", "js"), { line: 1, message: "`(` opened here is never closed" });
});

test("a Python test file is judged by its brackets, skipping strings and comments", () => {
  assert.equal(bracketProblem(GOOD_PY, "python"), null);
  assert.deepEqual(bracketProblem(BROKEN_PY, "python"), { line: 2, message: "`(` opened here is never closed" });
});

test("the built-in check knows JS, TS and Python files, and leaves JSX and other languages to parse_command", () => {
  for (const path of ["a.test.js", "a.spec.mjs", "a.test.cjs", "a.test.ts", "a.test.mts"]) assert.equal(parseKindOf(path), "js", path);
  assert.equal(parseKindOf("tests/test_a.py"), "python");
  for (const path of ["a.test.tsx", "a.test.jsx", "a_test.go", "a.rb"]) assert.equal(parseKindOf(path), null, path);
});

test("a file the check could not judge before the step is not judged after it; a new file is", () => {
  assert.equal(parseProblem({ path: "a.test.js", before: STRAY_JS, now: STRAY_JS }), null);
  assert.deepEqual(parseProblem({ path: "a.test.js", before: null, now: STRAY_JS }), { line: 8, message: "`}` closes nothing: a stray closer" });
  assert.deepEqual(parseProblem({ path: "a.test.js", before: GOOD_JS, now: STRAY_JS }), { line: 8, message: "`}` closes nothing: a stray closer" });
  assert.equal(parseProblem({ path: "a.test.tsx", before: null, now: STRAY_JS }), null);
});

test("the refusal names each file, its line and the error, and says nothing was committed", () => {
  const text = parseRefusalText([{ file: "tests/a.test.js", line: 8, message: "`}` closes nothing: a stray closer" }]);
  assert.match(text, /tests\/a\.test\.js does not parse: line 8: `\}` closes nothing: a stray closer/);
  assert.match(text, /nothing was committed/i);
});

test("a runner's parse_command takes its own changed test files; the rest go to pb's own check", () => {
  const config = {
    source_directory: ".",
    default_runner: "js",
    runners: {
      js: { name: "js", command: "node --test", test_directory: "tests/js", file_pattern: "*.test.mjs", run_args: [] },
      py: { name: "py", command: "pytest", test_directory: "tests/py", file_pattern: "test_*.py", run_args: [], parse_command: "python3 -m py_compile" },
    },
  };

  const { plans, own } = parsePlans(config, ["tests/js/a.test.mjs", "tests/py/test_a.py", "tests/py/test_b.py"]);

  assert.deepEqual(plans.map(({ argv, files }) => ({ argv, files })), [{ argv: ["python3", "-m", "py_compile", "tests/py/test_a.py", "tests/py/test_b.py"], files: ["tests/py/test_a.py", "tests/py/test_b.py"] }]);
  assert.deepEqual(own, ["tests/js/a.test.mjs"]);
  assert.throws(() => parsePlans({ ...config, runners: { ...config.runners, py: { ...config.runners.py, parse_command: "" } } }, ["tests/py/test_a.py"]), /parse_command/);
});

// ---------- wiring ----------

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const STAGE = "code-tdd";
const KEY = `${STAGE}.create-test-placeholders.-.r1.a1`;
const ISOLATED_GIT = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@e", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@e" };

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, ...ISOLATED_GIT }, stdio: ["ignore", "pipe", "pipe"] }).trim();

function makeRepo() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "parse-check-")));
  tempDirs.push(dir);
  git(dir, "init", "-q", "-b", "feature");
  mkdirSync(join(dir, "tests"));
  writeFileSync(join(dir, "tests", "add.test.mjs"), 'describe("add", () => {\n  it("adds", () => {});\n});\n');
  writeFileSync(join(dir, "fake.mjs"), "process.exit(0);\n");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "seed");
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "run", ".gitignore"), "*\n");
  const configText = JSON.stringify({ source_directory: ".", runners: { fake: { name: "fake", command: "node fake.mjs", test_directory: "tests", file_pattern: "*.mjs", run_args: [], selector_template: ["{test_file}::{test_function}"] } }, default_runner: "fake" });
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), configText);
  const ledgerPath = join(taskDir, "ledger.json");
  writeLedger(ledgerPath, {
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType: "bug_fix",
    owner: { sessionId: null, lastSeen: null }, task: "Task 1", plan: { path: "", title: "" },
    configHash: createHash("sha256").update(configText).digest("hex"), policy: { mode: "", source: "" },
    stage: { name: STAGE, status: "active", runId: "wf_1", attempt: 1, startedAt: null },
    stages: [], gates: {}, tests: {}, commits: [], retries: {}, spend: { agents: 0, tokens: 0 }, stop: null, needsHuman: null,
  });
  const row = { test_id: "t1", test_case_id: "c", scenario_id: "s", runner_id: "fake", test_file: "tests/add.test.mjs", test_function: "adds negatives" };
  writeFileSync(join(taskDir, "artifacts", `${KEY}.json`), JSON.stringify({ pb_key: KEY, ambiguity: "", commit_subject: "add placeholders", files_changed: ["tests/add.test.mjs"], tests: [row] }));
  return { dir, ledgerPath };
}

test("a placeholders step that leaves a stray closer is refused with the file, the line and the error, and nothing is committed", () => {
  const repo = makeRepo();
  const head = git(repo.dir, "rev-parse", "HEAD");
  writeFileSync(join(repo.dir, "tests", "add.test.mjs"), 'describe("add", () => {\n  it("adds", () => {});\n});\n  it.todo("adds negatives");\n});\n');

  const out = spawnSync(process.execPath, [CLI, "checkpoint", "--step", "placeholders", "--from", KEY], { cwd: repo.dir, env: { ...process.env, ...ISOLATED_GIT, CLAUDE_PLUGIN_ROOT: ROOT }, encoding: "utf8" });

  assert.equal(out.status, 1, out.stdout);
  assert.match(out.stderr, /tests\/add\.test\.mjs does not parse: line 5: `\}` closes nothing: a stray closer/);
  assert.equal(git(repo.dir, "rev-parse", "HEAD"), head);
  assert.equal(readLedger(repo.ledgerPath).stop, null, "a refusal is the step's to fix under its normal tries");
});
