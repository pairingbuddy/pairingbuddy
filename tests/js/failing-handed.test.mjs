// Scenario: a send-back a failing suite caused hands its failing tests on by exact id. The scenarios must cover each one
// by naming it (existing_test), the build runs them first, and a merge's modify/delete conflict is named to the mend.
// Live, T12c1 Mend 1 (2026-12-17): the safety net's suite failed on test_solo_progress_hook_file_is_absent, the run went
// back to intake as a bug fix, and the scenarios planned only "ARCHITECTURE.md has no markers", which already passed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handoffProblem } from "../../shared-node/stage-run.mjs";

import { failingBlock, failingCoverageProblem, failingIdsInTask, failingTestIds, fixKeepProblem, handedFirst, isHandedRow, namesHanded, scenariosProblem } from "../../shared-node/handoffs.mjs";
import { failureScanner, failingRuns } from "../../shared-node/test-run.mjs";
import { conflictMendTask, failingOf, mendTask, unitDeletedIn } from "../../shared-node/unit-end.mjs";

const HOOK = "tests/test_hook_registration.py::test_solo_progress_hook_file_is_absent";
const WRAPPER = "tests/test_js_suite.py::test_listed_js_files_pass";
const JS = "tests/js/real-runners-self-check.test.mjs::pytest: one test alone and its own file run in pb's forms, and pass";

// The pytest run as the live ledger recorded it, with the wrapper the scanner now names.
const liveRun = {
  runner: "pytest",
  exitCode: 1,
  timedOut: false,
  failures: [`FAILED ${HOOK}`, `FAILED ${WRAPPER}`],
  nested: ["FAILED tests/js/real-runners-self-check.test.mjs:", "not ok 2 - pytest: one test alone and its own file run in pb's forms, and pass", `FAILED ${HOOK}`],
  wrappers: ["test_listed_js_files_pass"],
};

test("the failing ids are exact, take the nested JS failures behind the wrapper, and leave the wrapper out", () => {
  assert.deepEqual(failingTestIds([liveRun]), [HOOK, JS]);
});

test("a run the scanner named no wrapper for keeps every outer failure", () => {
  const { wrappers: _none, ...older } = liveRun;

  assert.deepEqual(failingTestIds([older]), [HOOK, WRAPPER, JS]);
});

test("the scanner names the pytest test whose output held the nested failures", () => {
  const scanner = failureScanner();
  const output = [
    "=================================== FAILURES ===================================",
    "____________________ test_solo_progress_hook_file_is_absent ____________________",
    "E       AssertionError: assert not True",
    "__________________________ test_listed_js_files_pass ___________________________",
    "E         FAILED tests/js/real-runners-self-check.test.mjs:",
    "E         not ok 2 - pytest: one test alone",
    `FAILED ${HOOK}`,
    `FAILED ${WRAPPER} - AssertionError: 39...`,
    "",
  ].join("\n");

  scanner.add(Buffer.from(output));

  assert.deepEqual(scanner.lines(), [`FAILED ${HOOK}`, `FAILED ${WRAPPER}`]);
  assert.deepEqual(scanner.wrappers(), ["test_listed_js_files_pass"]);
});

// Live (#243 follow-up, 2026-12-21): a describe that failed only through its one subtest was handed on as a failing test,
// bare and file::name both, and pb's own older-test check then refused the case that covered it.
const LEDGER = "tests/js/pb-task-end.test.mjs";
const scanned = (lines) => {
  const scanner = failureScanner();
  scanner.add(Buffer.from(`${lines.join("\n")}\n`));
  return { failures: scanner.lines(), nested: scanner.nested() };
};

test("a describe that fails through its subtest is not a failing test of its own, in node's spec and TAP output", () => {
  const spec = ["  ✖ keeps the gate (1.0ms)", "  ✔ ok one (0.1ms)", "✖ what the ledger recorded must still stand (1.7ms)", "✖ top fails (0.1ms)", "✖ failing tests:", "✖ keeps the gate (1.0ms)", "✖ what the ledger recorded must still stand (1.7ms)"];
  const tap = ["    not ok 1 - keeps the gate", "    ok 2 - ok one", "not ok 1 - what the ledger recorded must still stand", "not ok 2 - top fails"];

  assert.deepEqual(scanned(spec).failures, ["✖ keeps the gate", "✖ top fails"]);
  assert.deepEqual(scanned(tap).failures, ["not ok 1 - keeps the gate", "not ok 2 - top fails"]);
});

test("behind a wrapper, the describe and the bare duplicates collapse to each real failing test once, by file::name", () => {
  const { nested } = scanned([`E   FAILED ${LEDGER}:`, "E     ✖ keeps the gate (1ms)", "E   ✖ what the ledger recorded must still stand (2ms)"]);
  const run = { failures: ["✖ keeps the gate"], nested };

  assert.deepEqual(failingTestIds([run]), [`${LEDGER}::keeps the gate`]);
});

test("a listed id that is the parent of another (a pytest class) is dropped, and a bare name gives way to its file::name", () => {
  const run = { failures: ["FAILED t/test_a.py::TestC", "FAILED t/test_a.py::TestC::test_x", "test_y", "FAILED t/test_b.py::test_y"] };

  assert.deepEqual(failingTestIds([run]), ["t/test_a.py::TestC::test_x", "t/test_b.py::test_y"]);
});

test("the failing ids go into a task and come back out of it, indented as a plan task is", () => {
  const block = failingBlock([HOOK, JS, "a `quoted` name"]);
  const task = `Mend 1 in T12c1: resolve it\n\n${block.split("\n").map((line) => `  ${line}`).join("\n")}\n\nType: bug_fix (pb's own: x)`;

  assert.deepEqual(failingIdsInTask(task), [HOOK, JS, "a 'quoted' name"]);
  assert.deepEqual(failingIdsInTask("a task with no failing tests"), []);
  assert.equal(failingBlock([]), "");
});

const marksCase = { scenario_id: "markers", description: "no markers", test_cases: [{ test_case_id: "no-markers", description: "ARCHITECTURE.md has no markers" }] };
const hookCase = { test_case_id: "hook-absent", description: "the hook file is gone", existing_test: { test_file: "tests/test_hook_registration.py", test_function: "test_solo_progress_hook_file_is_absent" } };
const jsCase = { test_case_id: "js-self-check", description: "the self-check passes", existing_test: { test_file: "tests/js/real-runners-self-check.test.mjs", test_function: "pytest: one test alone and its own file run in pb's forms, and pass" } };
const family = { family: [], family_none_reason: "searched" };

test("scenarios that name none of the handed failing tests are refused, naming each missing id", () => {
  const problem = scenariosProblem({ scenarios: [marksCase], ...family }, "bug_fix", [HOOK, JS]);

  assert.match(problem ?? "", /tests\/test_hook_registration\.py::test_solo_progress_hook_file_is_absent/);
  assert.match(problem ?? "", /real-runners-self-check\.test\.mjs::pytest: one test alone/);
  assert.match(problem ?? "", /already passes/, "a case that passes at RED is no cover");
});

test("a case whose words name the failing test is no cover: only its existing_test is", () => {
  const worded = { scenario_id: "w", description: "w", test_cases: [{ test_case_id: "words", description: `${HOOK} passes` }] };

  assert.deepEqual(failingCoverageProblem({ scenarios: [worded] }, [HOOK]) === null, false);
});

test("scenarios that cover every handed failing test by its existing_test pass", () => {
  const covered = { scenarios: [marksCase, { scenario_id: "suite", description: "the failing tests", test_cases: [hookCase, jsCase] }], ...family };

  assert.equal(scenariosProblem(covered, "bug_fix", [HOOK, JS]), null);
  assert.equal(scenariosProblem({ scenarios: [marksCase], ...family }, "bug_fix"), null, "nothing handed, nothing to cover");
});

test("a scenarios fix that drops a handed failing test's case is not kept", () => {
  const problem = fixKeepProblem("code-scenarios", { scenarios: [marksCase], ...family }, "bug_fix", [HOOK]);

  assert.match(problem ?? "", /test_solo_progress_hook_file_is_absent/);
});

test("pb's check of the standing scenarios refuses them for a handed failing test they do not cover", () => {
  const dir = mkdtempSync(join(tmpdir(), "pb-handed-"));
  const key = "code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1";
  writeFileSync(join(dir, `${key}.json`), JSON.stringify({ pb_key: key, scenarios: [marksCase], ...family }));
  const ledger = { taskType: "bug_fix", task: `Mend 1\n\n${failingBlock([HOOK])}`, stages: [], stage: { name: "code-tdd", status: "active", attempt: 1 } };

  try {
    assert.match(handoffProblem("code-scenarios", dir, ledger) ?? "", /test_solo_progress_hook_file_is_absent/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the build's handed rows run first, and only a row naming a handed test is one", () => {
  const rows = [
    { test_id: "markers", test_file: "tests/test_arch.py", test_function: "test_no_markers" },
    { test_id: "js", test_file: "tests/js/real-runners-self-check.test.mjs", test_function: "pytest: one test alone and its own file run in pb's forms, and pass", existing: true },
    { test_id: "hook", test_file: "tests/test_hook_registration.py", test_function: "test_solo_progress_hook_file_is_absent", existing: true },
  ];

  assert.deepEqual(handedFirst(rows, [HOOK, JS]), ["js", "hook", "markers"]);
  assert.equal(isHandedRow(rows[2], [HOOK]), true);
  assert.equal(isHandedRow({ ...rows[2], existing: false }, [HOOK]), false, "a new test is never a handed one");
  assert.equal(isHandedRow(rows[0], [HOOK]), false);
});

// Live (2026-12-18): a node:test failure behind the pytest wrapper came out with no file, just its name, and the
// scenarios that named it with its file were refused as not covering it.
const BARE = "real tree has no retired patterns and no tracker terms";
const retired = { test_file: "tests/js/retired.test.mjs", test_function: BARE };

test("a handed id names a test by its name, and by its file too when both sides carry one", () => {
  assert.equal(namesHanded(BARE, retired), true, "a bare name matches on name alone");
  assert.equal(namesHanded(`tests/js/retired.test.mjs::${BARE}`, retired), true);
  assert.equal(namesHanded(`tests/js/other.test.mjs::${BARE}`, retired), false, "the same name in another file is another test");
  assert.equal(namesHanded("another name", retired), false);
});

test("pb's check of the standing scenarios takes a bare-name handed test as covered by the existing_test of that name", () => {
  const dir = mkdtempSync(join(tmpdir(), "pb-handed-"));
  const key = "code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1";
  const covers = { scenario_id: "retired", description: "r", test_cases: [{ test_case_id: "retired", description: "r", existing_test: retired }] };
  writeFileSync(join(dir, `${key}.json`), JSON.stringify({ pb_key: key, scenarios: [covers], ...family }));
  const ledger = { taskType: "bug_fix", task: `Mend 1\n\n${failingBlock([BARE])}`, stages: [], stage: { name: "code-tdd", status: "active", attempt: 1 } };

  try {
    assert.equal(handoffProblem("code-scenarios", dir, ledger), null);
    assert.equal(isHandedRow({ ...retired, existing: true }, [BARE]), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a unit's failing suite keeps its nested failures, so a red-suite Mend hands them on", () => {
  const kept = failingRuns([liveRun])[0];
  const suite = { passed: false, head: "a".repeat(40), runs: [{ ...liveRun, argv: [], durationMs: 1, excerpt: "" }] };

  assert.deepEqual(kept.nested, liveRun.nested);
  assert.deepEqual(kept.wrappers, liveRun.wrappers);
  assert.deepEqual(failingOf(suite)[0].nested, liveRun.nested);
  const { text } = mendTask("T12c1", 2, { head: "a".repeat(40), failing: [kept] });
  assert.deepEqual(failingIdsInTask(text), [HOOK, JS]);
});

test("a file the unit deleted that the base changed is named to the mend, never kept silently", () => {
  const status = ["UU ARCHITECTURE.md", "DU hooks/solo-progress.mjs", "UD docs/kept.md", "M  other.txt"];
  const merge = { sha: "78246cc915fee53686d031db998e0cad87369139", target: "origin/main", files: ["ARCHITECTURE.md", "hooks/solo-progress.mjs"], deleted: ["hooks/solo-progress.mjs"] };

  assert.deepEqual(unitDeletedIn(status), ["hooks/solo-progress.mjs"]);
  const { text } = conflictMendTask("T12c1", 1, merge);
  assert.match(text, /hooks\/solo-progress\.mjs/);
  assert.match(text, /deleted/);
  assert.match(text, /\*\*Files with conflict markers:\*\* ARCHITECTURE\.md\./, "the deleted file holds no marker");
});
