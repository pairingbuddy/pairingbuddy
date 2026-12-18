// An edge gap is behaviour a step outside RED and GREEN would have written with no failing test first. Live (2026-12-18):
// the human said the 8 gaps already had tests in the repo, and pb could only send the task back again, since a gap counts
// as built only by a test written for it in the task. Now the human names an existing test for a gap
// (pb human edge-test <gap-id> <test file>::<test name>), and pb takes it only when that test is at HEAD, is no grep of the
// source, runs code in the files the gap's behaviour lives in, and passes. Then the one rule (edgeGapStates) counts the gap
// built, so pb status and the task's end agree.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

import { EXISTING_TEST_BY, edgeGapStates, existingTestProblem, gapFiles, unbuiltEdgeGaps } from "../../shared-node/edge-behaviour.mjs";
import { makeRepo, pb } from "./cli-repo-fixture.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";
import { pbJson } from "./pb-json.mjs";

const gap = (id, text, more = {}) => ({ id, text, from: { stage: "code-safety-net", attempt: 1, step: "fix", files: ["src/reader.mjs"] }, ...more });
const BEHAVIOUR_TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { readText } from "../src/reader.mjs";

test("skips a blank first line", () => {
  assert.equal(readText("\\nhello"), "hello");
});
`;
const GREP_TEST = `import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

test("skips a blank first line", () => {
  const text = readFileSync("src/reader.mjs", "utf8");
  assert.ok(text.includes("blank"));
});
`;

test("the files a gap's behaviour lives in: the ones recorded when it was handed back, and the paths its text names", () => {
  assert.deepEqual(gapFiles(gap("edge-1", "the reader skips a blank first line")), ["src/reader.mjs"]);
  assert.deepEqual(gapFiles({ id: "edge-2", text: "`src/writer.py` keeps the trailing newline", from: {} }), ["src/writer.py"]);
  assert.deepEqual(gapFiles({ id: "edge-3", text: "the index keeps its order", from: {} }), []);
});

test("an existing test may stand for a gap only when it is at HEAD, is no grep of the source, and the gap has code pb can take away", () => {
  const facts = { gap: gap("edge-1", "the reader skips a blank first line"), testFile: "tests/reader.test.mjs", testName: "skips a blank first line" };

  assert.equal(existingTestProblem({ ...facts, text: BEHAVIOUR_TEST }), null);
  assert.match(existingTestProblem({ ...facts, text: null }), /not in the repo at HEAD/);
  assert.match(existingTestProblem({ ...facts, text: BEHAVIOUR_TEST, testName: "reads an empty file" }), /no test "reads an empty file" in tests\/reader.test.mjs at HEAD/);
  assert.match(existingTestProblem({ ...facts, text: GREP_TEST }), /reads a file's text and only matches words in it/);
  assert.equal(existingTestProblem({ ...facts, text: BEHAVIOUR_TEST.replace("../src/reader.mjs", "../src/app.mjs") }), null, "what it imports no longer decides: pb's proof does, taking the gap's code away and seeing the test fail");
  assert.match(existingTestProblem({ ...facts, gap: { id: "edge-3", text: "the index keeps its order", from: {} }, text: BEHAVIOUR_TEST }), /names no file/);
  assert.equal(existingTestProblem({ ...facts, gap: { id: "edge-3", text: "the index keeps its order", from: {} }, text: BEHAVIOUR_TEST, taskFiles: ["src/reader.mjs"] }), null, "with no file of its own, the code files the task changed stand for it");
});

test("a Python test's imports reach the module by its dotted name", () => {
  const text = "from app.reader import read_text\n\ndef test_skips_blank():\n    assert read_text('\\nhi') == 'hi'\n";
  assert.equal(existingTestProblem({ gap: gap("edge-1", "x", { from: { files: ["src/app/reader.py"] } }), testFile: "tests/test_reader.py", testName: "test_skips_blank", text }), null);
});

test("a gap the human named a passing existing test for is built, by the one rule pb status and the task's end read", () => {
  const proof = { files: ["src/reader.mjs"], ref: "b".repeat(40), what: "before the task", mutation: "before", exitCode: 1, excerpt: "1 failed" };
  const named = { test_file: "tests/reader.test.mjs", test_function: "skips a blank first line", head: "a".repeat(40), proof };
  const unproven = { ...named, proof: undefined };
  const tests = { edgeGaps: [gap("edge-1", "the reader skips a blank first line", { existingTest: named }), gap("edge-2", "the writer keeps the newline"), gap("edge-3", "the reader keeps tabs", { existingTest: unproven })] };

  const states = edgeGapStates({ tests, rows: [] });

  assert.deepEqual(states.map(({ id, built }) => [id, built]), [["edge-1", true], ["edge-2", false], ["edge-3", false]], "a named test builds a gap only once pb proved it fails without the gap's code");
  assert.equal(states[0].by, `${EXISTING_TEST_BY}: tests/reader.test.mjs::skips a blank first line`);
  assert.deepEqual(unbuiltEdgeGaps({ tests, rows: [] }).map(({ id }) => id), ["edge-2", "edge-3"]);
});

// The one wiring test: the verb, against a real repo and a real test run.
const NODE_CONFIG = JSON.stringify({ source_directory: ".", runners: { node: { name: "node", command: "node --test", test_directory: "tests", file_pattern: "*.test.mjs", run_args: [], selector_template: ["--test-name-pattern=^{test_function}$", "{test_file}"] } }, default_runner: "node" });
const FAILING_TEST = `
test("keeps a word", () => {
  assert.equal(readText("hello"), "goodbye");
});
`;
// Passes with the gap's code and without it: it does not test the behaviour.
const BLIND_TEST = `
test("reads a word", () => {
  assert.equal(readText("hello"), "hello");
});
`;
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const commitAll = (dir, message) => {
  execFileSync("git", ["add", "src", "tests"], { cwd: dir });
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-qm", message], { cwd: dir, env: GIT_ENV });
  return execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
};
const statusOf = (dir) => execFileSync("git", ["status", "--porcelain"], { cwd: dir, encoding: "utf8" });

test("pb human edge-test takes a passing test only once its proof fails it with the gap's code taken away, and leaves the tree as it was", () => {
  const configHash = createHash("sha256").update(NODE_CONFIG).digest("hex");
  const repo = makeRepo({ ledger: { configHash, tests: { edgeGaps: [gap("edge-1", "the reader skips a blank first line")] } } });
  writeFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"), NODE_CONFIG);
  mkdirSync(join(repo.dir, "src"), { recursive: true });
  mkdirSync(join(repo.dir, "tests"), { recursive: true });
  writeFileSync(join(repo.dir, "src", "reader.mjs"), "export const readText = (text) => text;\n");
  writeFileSync(join(repo.dir, "tests", "reader.test.mjs"), `${BEHAVIOUR_TEST}${FAILING_TEST}${BLIND_TEST}`);
  commitAll(repo.dir, "reader");
  const withBehaviour = 'export const readText = (text) => text.replace(/^\\n/, "");\n';
  writeFileSync(join(repo.dir, "src", "reader.mjs"), withBehaviour);
  const wrote = commitAll(repo.dir, "skip a blank first line");
  updateLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), (ledger) => ({ ...ledger, commits: [wrote] }));
  const clean = statusOf(repo.dir);

  const failing = pb(repo, "human", "edge-test", "edge-1", "tests/reader.test.mjs::keeps a word");
  assert.equal(failing.code, 1);
  assert.match(failing.stderr, /does not pass/);

  const blind = pb(repo, "human", "edge-test", "edge-1", "tests/reader.test.mjs::reads a word");
  assert.equal(blind.code, 1);
  assert.match(blind.stderr, /still passes with src\/reader\.mjs put back as it was before the task/);
  assert.equal(repo.ledger().tests.edgeGaps[0].existingTest, undefined);

  const { code, stdout, stderr } = pb(repo, "human", "edge-test", "edge-1", "tests/reader.test.mjs::skips a blank first line");
  assert.equal(code, 0, stderr);
  assert.equal(pbJson(stdout).built, true);
  const { existingTest } = repo.ledger().tests.edgeGaps[0];
  assert.equal(existingTest.test_function, "skips a blank first line");
  assert.deepEqual(existingTest.proof.files, ["src/reader.mjs"]);
  assert.equal(existingTest.proof.mutation, "before");
  assert.notEqual(existingTest.proof.exitCode, 0);
  assert.match(existingTest.proof.excerpt, /'\\nhello' !== 'hello'/, "the failing output of the test with the code as it was before");
  assert.equal(readFileSync(join(repo.dir, "src", "reader.mjs"), "utf8"), withBehaviour, "the code is back byte for byte");
  assert.equal(statusOf(repo.dir), clean, "and the tree is as it was");
});
