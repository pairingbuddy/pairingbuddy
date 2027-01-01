// Final checks are pb's, never test cases (live, a base-merge Mend, 2026-12-16): the scenarios listed "full-suite-passes"
// and "lint-and-format-clean" as test cases, the build wrote a test that spawned `uv run pytest` from inside the JS suite,
// and that one test kept the suite red. pb runs the full suite, lint and format itself at every task's end, and a live
// smoke run is a final check. Each rule is a pure function here; one wiring test each sits with the stage it guards.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { finalCheckKind, scenariosProblem } from "../../shared-node/handoffs.mjs";
import { FINAL_CHECK_CRITERION, addedLines, finalCheckRowIds, heavyTestProblem, suiteSpawnProblem } from "../../shared-node/final-checks.mjs";
import { DEFAULT_MAX_TEST_SECONDS, maxTestSecondsOf } from "../../shared-node/test-run.mjs";
import { MEND_CONTEXT, conflictMendTask, mendTask } from "../../shared-node/unit-end.mjs";
import { reworkTask } from "../../shared-node/questions.mjs";

const caseOf = (test_case_id, description = test_case_id) => ({ test_case_id, description });
const scenarios = (...cases) => ({ scenarios: [{ scenario_id: "s", description: "s", test_cases: cases }] });

describe("a final check listed as a test case", () => {
  for (const [id, description, kind] of [
    ["full-suite-passes", "the full suite and lint pass is the acceptance run", "suite"],
    ["suite-green", "The full suite passes after the merge", "suite"],
    ["all-green", "All tests pass at HEAD", "suite"],
    ["criterion", "The full suite, lint and format pass", "suite"],
    ["lint-and-format-clean", "ruff lint and format are clean", "lint"],
    ["ruff-check-passes", "ruff check passes", "lint"],
    ["smoke-s1-s6", "S1 to S6 pass live within their caps", "smoke"],
    ["smoke-run", "the live smoke run S3 passes", "smoke"],
  ]) {
    test(`${id} is a ${kind} final check`, () => {
      assert.equal(finalCheckKind(caseOf(id, description)), kind);
    });
  }

  for (const [id, description] of [
    ["publish-refuses-red-suite", "pb publish refuses when the full suite fails"],
    ["suite-runs-lint", "the full suite runs the lint commands after the tests"],
    ["format-keeps-keys", "format passes through unknown keys"],
    ["smoke-parser", "the smoke runner parses a recorded run"],
  ]) {
    test(`${id} is a test of the code, not a final check`, () => {
      assert.equal(finalCheckKind(caseOf(id, description)), null);
    });
  }

  // A final check listed as a case is pb's to cut (cutFinalCheckTests), never a refusal of the scenarios.
  test("scenarios that list final checks as cases stand: pb cuts them itself", () => {
    const result = scenarios(caseOf("keeps-both-sides", "the merge keeps both sides"), caseOf("full-suite-passes"), caseOf("lint-and-format-clean"), caseOf("smoke-s1", "S1 passes live"));

    assert.equal(scenariosProblem(result, "new_feature"), null);
  });

  test("scenarios with no final check among their cases pass", () => {
    assert.equal(scenariosProblem(scenarios(caseOf("keeps-both-sides", "the merge keeps both sides")), "new_feature"), null);
  });

  // pb runs every final check it can itself, so a check that needs no person must give the command pb runs.
  test("a final check that needs no person and gives no command is refused: the agent writes its command", () => {
    const withChecks = (final_checks) => ({ ...scenarios(caseOf("keeps-both-sides")), final_checks });

    assert.match(scenariosProblem(withChecks([{ check_id: "docker-up", description: "the stack starts in Docker" }]), "new_feature"), /docker-up[\s\S]*command[\s\S]*needs_person/);
    assert.equal(scenariosProblem(withChecks([{ check_id: "docker-up", description: "the stack starts in Docker", command: "docker compose up --wait" }]), "new_feature"), null);
    assert.equal(scenariosProblem(withChecks([{ check_id: "live-model", description: "S1 passes against the paid model", needs_person: true }]), "new_feature"), null);
  });

  test("the rows of tests already built for one are named, by their case or their own id", () => {
    const rows = [
      { test_id: "full-suite-passes", test_case_id: "full-suite-passes", test_case_description: "the full suite and lint pass" },
      { test_id: "t2", test_case_id: "lint-and-format-clean" },
      { test_id: "keeps-both", test_case_id: "keeps-both", test_case_description: "the merge keeps both sides" },
    ];

    assert.deepEqual(finalCheckRowIds(rows), ["full-suite-passes", "t2"]);
  });
});

describe("a test body that runs the project's own suite or lint", () => {
  const config = { runners: { py: { command: "uv run pytest" }, js: { command: "node --test" } }, lint_commands: ["uv run ruff check .", "uv run ruff format --check ."] };

  test("spawning the runner's command with no selector is refused", () => {
    const body = 'const r = spawnSync("uv", ["run", "pytest", "-q"], { env: { ...process.env, PB_INNER: "1" }, timeout: 1_500_000 });';

    assert.match(suiteSpawnProblem(body, config) ?? "", /uv run pytest.*final check pb runs/);
  });

  test("a Python subprocess running the whole suite as one string is refused", () => {
    assert.match(suiteSpawnProblem('subprocess.run("uv run pytest", shell=True, check=True)', config) ?? "", /uv run pytest/);
  });

  test("spawning a lint command is refused", () => {
    assert.match(suiteSpawnProblem('execFileSync("uv", ["run", "ruff", "format", "--check", "."]);', config) ?? "", /ruff format --check/);
  });

  test("a runner given one test file or selector is allowed", () => {
    assert.equal(suiteSpawnProblem('spawnSync("node", ["--test", "tests/js/fixtures/one.test.mjs"]);', config), null);
    assert.equal(suiteSpawnProblem('subprocess.run(["uv", "run", "pytest", "tests/test_a.py::test_x"])', config), null);
  });

  test("the commands named as data, with no process started near them, are allowed", () => {
    assert.equal(suiteSpawnProblem('const cfg = { command: "uv run pytest", lint_commands: ["uv run ruff check ."] };', config), null);
  });

  test("only the lines a change adds are read", () => {
    assert.deepEqual(addedLines("a\nb\nb\n", "a\nb\nc\nb\nb\n"), ["c", "b"]);
    assert.deepEqual(addedLines(null, "x\ny"), ["x", "y"]);
  });
});

describe("a test over its weight", () => {
  const row = { test_id: "t1", test_function: "widget_totals" };
  // The runner's process took a minute (a whole suite run to report one test); only the test's own time is weighed.
  const run = (excerpt) => ({ durationMs: 60_000, timedOut: false, excerpt });

  test("a test whose runner reports it over the limit is sent back to be a fast unit test", () => {
    const problem = heavyTestProblem(run("(fail) widget_totals [12400ms]\n"), 5, row);

    assert.match(problem ?? "", /t1 took 12s.*5s.*fast unit test/);
    assert.match(problem ?? "", /max_test_seconds/);
  });

  test("the test's own reported time is read from each runner's form", () => {
    for (const excerpt of ["(fail) widget_totals [6.2s]", "(fail) widget_totals: orders [6200ms]", "✖ widget_totals (6200.5ms)", "6.20s call     tests/test_widget.py::widget_totals"]) {
      assert.match(heavyTestProblem(run(`${excerpt}\n`), 5, row) ?? "", /took 6s/, excerpt);
    }
  });

  test("a test reported within the limit is not weighed, however long its runner's process took", () => {
    assert.equal(heavyTestProblem(run("(pass) orders [9000ms]\n(fail) widget_totals [12.5ms]\nRan 433 tests across 56 files. [41.10s]\n"), 5, row), null);
  });

  test("a runner that reports no time for the test and no count of tests run is not judged from its wall time", () => {
    assert.equal(heavyTestProblem(run("FAILED tests/test_widget.py::widget_totals\n(fail) widget_totals_more [9000ms]\n"), 5, row), null);
  });

  test("a run of that one test alone that prints no time for it is weighed by its wall time", () => {
    assert.match(heavyTestProblem(run("tests/test_widget.py::widget_totals FAILED\n1 failed in 0.50s\n"), 5, row) ?? "", /t1 took 60s/);
  });

  test("a run of many tests that prints no time for this one is not judged", () => {
    assert.equal(heavyTestProblem(run("tests/test_widget.py::widget_totals FAILED\n1 failed, 39 passed in 0.50s\n"), 5, row), null);
  });

  test("the time printed for the test wins over the wall time of a run of it alone", () => {
    assert.equal(heavyTestProblem(run("0.20s call     tests/test_widget.py::widget_totals\n1 failed in 0.50s\n"), 5, row), null);
  });

  test("a row that names no test function is weighed by its test id, never by every line", () => {
    assert.equal(heavyTestProblem(run("Ran 433 tests across 56 files. [41.10s]\n"), 5, { test_id: "t1" }), null);
    assert.match(heavyTestProblem(run("(fail) t1 [7s]\n"), 5, { test_id: "t1" }) ?? "", /took 7s/);
  });

  test("a run that timed out is not weighed", () => {
    assert.equal(heavyTestProblem({ durationMs: 900_000, timedOut: true, excerpt: "(fail) widget_totals [900000ms]" }, 5, row), null);
  });

  test("the limit is the runner's max_test_seconds, 5 by default", () => {
    const config = { runners: { a: { command: "x", run_args: [], test_directory: "t" }, b: { command: "x", run_args: [], test_directory: "t", max_test_seconds: 20 } } };

    assert.equal(DEFAULT_MAX_TEST_SECONDS, 5);
    assert.equal(maxTestSecondsOf(config, { runner_id: "a" }), 5);
    assert.equal(maxTestSecondsOf(config, { runner_id: "b" }), 20);
    assert.throws(() => maxTestSecondsOf({ runners: { c: { command: "x", run_args: [], test_directory: "t", max_test_seconds: 0 } } }, { runner_id: "c" }), /max_test_seconds/);
  });
});

describe("the task text pb writes", () => {
  const merge = { sha: "a".repeat(40), target: "main", files: ["a.txt"] };
  const failing = [{ runner: "py", excerpt: "E" }];

  test("every mend and rework task names the full suite as a final check pb runs, never as a criterion to test", () => {
    const texts = [conflictMendTask("U", 1, merge).text, mendTask("U", 1, { head: "b".repeat(40), failing }).text, reworkTask("U", 1, { task: "Task 1", ambiguity: "Q?", answer: "A" }).text, MEND_CONTEXT];

    for (const text of texts) {
      assert.doesNotMatch(text, /The full suite passes\./, text);
      assert.ok(text.includes(FINAL_CHECK_CRITERION), text);
    }
    assert.match(FINAL_CHECK_CRITERION, /final check pb runs itself.*not a test case/);
  });
});
