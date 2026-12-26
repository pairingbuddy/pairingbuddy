// Green must mean green: a run that was meant to run selected tests and ran none of them is "not run", never a pass, and a
// skipped test is neither passing nor covering. Live (an older pb): a test declared with a parameterised name
// (`it.each(rows)("handles %s")`) was selected by its template, the runner matched nothing and exited 0, and four failing
// tests were hidden; tests that skip when an environment is missing (`describe.skipIf(!process.env.TODO_DB_URL)`) were
// taken as already covering the planned ones. Pure rules over shared-node/test-run.mjs.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { judgedRecord, suiteGreen } from "../../shared-node/baseline.mjs";
import { batchSpeaksForAll, closedCheckGroups, namesTest, ranNoTest, runRecord, testPlan } from "../../shared-node/test-run.mjs";

const runner = (extra) => ({ name: "r", command: "run-tests", test_directory: "tests", file_pattern: "*.test.ts", run_args: [], ...extra });
const VITEST = runner({ command: "npx vitest run", selector_template: ["{test_file}", "-t", "{test_function}"] });
const NODE = runner({ command: "node --test", file_pattern: "*.test.mjs", selector_template: ["--test-name-pattern=^{test_function}$", "{test_file}"] });
const PYTEST = runner({ command: "pytest -q", file_pattern: "test_*.py", selector_template: ["{test_file}::{test_function}"] });
const config = { runners: { vitest: VITEST, node: NODE, py: PYTEST }, default_runner: "vitest" };
const row = (runner_id, test_function, test_file = "tests/todo.test.ts") => ({ test_id: "t1", runner_id, test_file, test_function });
const argvOf = (r) => testPlan(config, r).argv;
const passed = (excerpt) => ({ exitCode: 0, timedOut: false, excerpt });

describe("a templated test name selects the cases it expands to", () => {
  test("printf placeholders become wildcards in a pattern flag's value", () => {
    for (const token of ["%s", "%d", "%i", "%f", "%j", "%o", "%O", "%p", "%#"]) {
      assert.deepEqual(argvOf(row("vitest", `adds a todo with ${token} items`)), ["npx", "vitest", "run", "tests/todo.test.ts", "-t", "adds a todo with .* items"], token);
    }
  });

  test("$-interpolation becomes a wildcard too, and %% stays a literal percent sign", () => {
    assert.deepEqual(argvOf(row("vitest", "renders $label as $state.name")).at(-1), "renders .* as .*");
    assert.deepEqual(argvOf(row("vitest", "case $0 of $#")).at(-1), "case .* of .*");
    assert.deepEqual(argvOf(row("vitest", "shows 100%% done")).at(-1), "shows 100% done");
  });

  test("the fixed parts of a template stay escaped", () => {
    assert.deepEqual(argvOf(row("vitest", "sums (%d + %d)")).at(-1), String.raw`sums \(.* \+ .*\)`);
    assert.deepEqual(argvOf(row("node", "handles %s", "tests/widget.test.mjs")), ["node", "--test", "--test-name-pattern=^handles .*$", "tests/widget.test.mjs"]);
  });

  test("a name the runner reads literally keeps its words; a pytest id with a templated parameter selects every case", () => {
    assert.deepEqual(argvOf(row("py", "test_adds_todo", "tests/test_todo.py")), ["pytest", "-q", "tests/test_todo.py::test_adds_todo"]);
    assert.deepEqual(argvOf(row("py", "test_adds_todo[%s]", "tests/test_todo.py")), ["pytest", "-q", "tests/test_todo.py::test_adds_todo"]);
  });

  test("a run names a templated test when it names any case of it", () => {
    assert.equal(namesTest({ failures: ["× handles empty"], excerpt: "" }, row("vitest", "handles %s")), true);
    assert.equal(namesTest({ failures: [], excerpt: "FAIL tests/todo.test.ts > handles 3 items" }, row("vitest", "handles %d items")), true);
    assert.equal(namesTest({ failures: [], excerpt: "FAIL tests/todo.test.ts > other" }, row("vitest", "handles %s")), false);
  });

  test("node --test passing every case of a templated test ran it", () => {
    const r = row("node", "handles %s", "tests/widget.test.mjs");
    assert.equal(ranNoTest(testPlan(config, r), passed("✔ handles empty (1ms)\n✔ handles full (1ms)\nℹ tests 2\nℹ pass 2\nℹ fail 0\n"), r), null);
  });
});

describe("a selection that ran none of its tests is not run, never a pass", () => {
  const r = row("vitest", "adds a todo");
  const plan = () => testPlan(config, r);

  test("vitest: every selected test skipped, or none found", () => {
    assert.match(ranNoTest(plan(), passed(" ↓ tests/todo.test.ts (4 tests | 4 skipped)\n Test Files  1 skipped (1)\n      Tests  4 skipped (4)\n"), r) ?? "", /ran none of the tests it selected \(4 skipped\)/);
    assert.match(ranNoTest(plan(), passed(" Test Files  1 skipped (1)\n      Tests  no tests\n"), r) ?? "", /ran none/);
  });

  test("jest, pytest, mocha and bun summaries that ran nothing", () => {
    for (const excerpt of ["Tests:       4 skipped, 4 total\n", "4 skipped in 0.02s\n", "====== 3 deselected in 0.01s ======\n", "  0 passing (2ms)\n  4 pending\n", " 0 pass\n 4 skip\n 0 fail\n"]) {
      assert.notEqual(ranNoTest(plan(), passed(excerpt), r), null, excerpt);
    }
  });

  test("a summary where the selected test ran still passes", () => {
    for (const excerpt of ["      Tests  1 passed | 3 skipped (4)\n", "Tests:       3 skipped, 1 passed, 4 total\n", "1 passed, 3 deselected in 0.02s\n", "  1 passing (2ms)\n"]) {
      assert.equal(ranNoTest(plan(), passed(excerpt), r), null, excerpt);
    }
  });

  test("a batch that ran fewer tests than it selected does not speak for all of them", () => {
    const [group] = closedCheckGroups(config, [{ ...row("py", "test_a", "tests/test_todo.py"), test_id: "a" }, { ...row("py", "test_b", "tests/test_todo.py"), test_id: "b" }]);
    assert.equal(batchSpeaksForAll(group.batch, passed("1 passed, 1 skipped in 0.02s\n"), group.rows), false);
    assert.equal(batchSpeaksForAll(group.batch, passed("2 passed in 0.02s\n"), group.rows), true);
  });
});

describe("a skipped test is neither passing nor covering", () => {
  test("the target named as skipped, whatever the exit code, is not run", () => {
    const cases = [
      ["vitest", "adds a todo", " ↓ adds a todo [skipped]\n      Tests  1 failed | 1 skipped (2)\n"],
      ["vitest", "adds a todo", "  ○ skipped adds a todo\nTests:       1 failed, 1 skipped, 2 total\n"],
      ["node", "adds a todo", "﹣ adds a todo (0.1ms) # SKIP\nℹ pass 0\nℹ fail 1\n"],
      ["py", "test_adds_todo", "tests/test_todo.py::test_adds_todo SKIPPED (no database)\n"],
    ];
    for (const [id, name, excerpt] of cases) {
      const r = row(id, name);
      assert.match(ranNoTest(testPlan(config, r), { exitCode: 1, timedOut: false, excerpt }, r) ?? "", /skipped/, `${id}: ${excerpt}`);
    }
  });

  test("another test skipped beside a target that ran is no matter", () => {
    const r = row("vitest", "adds a todo");
    assert.equal(ranNoTest(testPlan(config, r), passed(" ↓ adds a todo twice [skipped]\n ✓ adds a todo\n      Tests  1 passed | 1 skipped (2)\n"), r), null);
  });
});

describe("a whole-suite run that ran no test is not green", () => {
  test("a runner that exits 0 having run nothing fails the record, its lint checks aside", () => {
    const plans = [{ runner: "vitest", failureCodes: [1] }, { runner: "lint", failureCodes: [1] }];
    const record = runRecord(plans, [{ runner: "vitest", exitCode: 0, excerpt: "      Tests  no tests\n" }, { runner: "lint", exitCode: 0, excerpt: "" }], { name: "code-tdd", attempt: 1 });
    assert.equal(record.passed, false);
    assert.equal(record.runs[0].ranNone, true);
    assert.equal(record.runs[1].ranNone, undefined);
  });

  test("a runner that ran no test at the baseline too is excused as the same broken runner, and named failing otherwise", () => {
    const none = { runner: "vitest", exitCode: 0, timedOut: false, ranNone: true, excerpt: "" };
    const record = { stage: "code-tdd", attempt: 1, passed: false, runs: [none] };
    const facts = { mergedSince: false };
    assert.equal(suiteGreen(judgedRecord(record, { greenBefore: null, runs: [none] }, facts)), true, "the baseline ran none either");
    assert.equal(suiteGreen(judgedRecord(record, { greenBefore: null, runs: [{ ...none, ranNone: undefined }] }, facts)), false, "it ran tests at the baseline");
  });

  test("a runner that ran its tests stays green", () => {
    const record = runRecord([{ runner: "vitest", failureCodes: [1] }], [{ runner: "vitest", exitCode: 0, excerpt: "      Tests  12 passed (12)\n" }], { name: "code-tdd", attempt: 1 });
    assert.equal(record.passed, true);
  });
});
