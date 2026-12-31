// The full-suite plan of each runner, and what counts as a selected run that ran a test (live T4d run: `node --test tests/js`
// ran every .mjs in the folder, helper shims that wait on stdin included, so the safety net's check hung past its timeout).
import "./isolated-tmpdir.mjs";
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { TestRunRefused, failedRunsText, fullSuitePlans, isTestFileOf, runPlan, withFileRunner } from "../../shared-node/test-run.mjs";

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function repoWith(files) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pb-full-plan-")));
  tempDirs.push(dir);
  for (const file of files) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), "");
  }
  return dir;
}

const config = (runner) => ({ runners: { r: { test_directory: "tests/js", run_args: [], ...runner } }, default_runner: "r" });

describe("the full-suite plan", () => {
  test("node --test gets its file_pattern under the folder as one glob, never a word per file, however many match", () => {
    const root = repoWith([...Array.from({ length: 50 }, (_, i) => `tests/js/deep/t${i}.test.mjs`), "tests/js/helper-shim.mjs"]);

    const [plan] = fullSuitePlans(config({ command: "node --test", file_pattern: "*.test.mjs" }), root);

    assert.deepEqual(plan.argv, ["node", "--test", "tests/js/**/*.test.mjs"]);
  });

  test("node --test with a file_pattern that names a path gets it as it is", () => {
    const [plan] = fullSuitePlans(config({ command: "node --test", file_pattern: "tests/js/**/*.test.mjs" }), repoWith([]));

    assert.deepEqual(plan.argv, ["node", "--test", "tests/js/**/*.test.mjs"]);
  });

  test("the glob node --test gets runs the matching tests and skips helpers and node_modules", async () => {
    const root = repoWith([]);
    for (const [file, body] of [["tests/js/a.test.mjs", 'import t from "node:test"; t("a", () => {});'], ["tests/js/helper-shim.mjs", "process.stdin.resume();"], ["tests/js/node_modules/x/c.test.mjs", "throw new Error('not ours');"]]) {
      mkdirSync(join(root, file, ".."), { recursive: true });
      writeFileSync(join(root, file), body);
    }
    const [plan] = fullSuitePlans(config({ command: "node --test", file_pattern: "*.test.mjs" }), root);

    const run = await runPlan({ ...plan, argv: [process.execPath, ...plan.argv.slice(1)], timeoutMs: 30_000 }, root);

    assert.equal(run.exitCode, 0, run.excerpt);
    assert.match(run.excerpt, /pass 1/);
  });

  // Live, 2026-12-31: a node --test runner added for one file had a pattern that took every test file; the full suite ran
  // the other runner's files under node --test and went red on files no unit changed. A file has one owner, the first
  // runner that takes it, in every run.
  describe("runners whose patterns overlap", () => {
    const files = ["orders/web/cart.test.mjs", "orders/web/pay.test.mjs", "orders/api/widget.test.mjs"];
    const runners = (first, second) => ({ runners: Object.fromEntries([first, second]), default_runner: first[0] });
    const broad = ["broad", { command: "node --test", test_directory: ".", file_pattern: "*.test.mjs", run_args: [] }];
    const narrow = (command) => ["narrow", { command, test_directory: "orders/web", file_pattern: "*.test.mjs", run_args: [] }];

    test("a broad runner after a narrow one runs only the files the narrow one does not own, each named", () => {
      const plans = fullSuitePlans(runners(narrow("npx vitest run"), broad), repoWith(files));

      assert.deepEqual(plans.map(({ argv }) => argv), [["npx", "vitest", "run", "orders/web"], ["node", "--test", "orders/api/widget.test.mjs"]]);
    });

    test("a narrow runner after a broad one owns no file, so the full suite runs it on none", () => {
      const plans = fullSuitePlans(runners(broad, narrow("node --test")), repoWith(files));

      assert.deepEqual(plans.map(({ runner, argv }) => [runner, argv]), [["broad", ["node", "--test", "**/*.test.mjs"]]]);
    });

    test("a test row naming the later runner that also takes its file runs under the file's owner, as the full suite runs it", () => {
      const row = withFileRunner(runners(narrow("npx vitest run"), broad), { test_id: "t1", runner_id: "broad", test_file: "orders/web/cart.test.mjs", test_function: "adds a widget" });

      assert.equal(row.runner_id, "narrow");
    });
  });

  test("node --test with no file_pattern keeps the folder, as node itself picks its test files", () => {
    const root = repoWith(["tests/js/a.test.mjs"]);

    const [plan] = fullSuitePlans(config({ command: "node --test" }), root);

    assert.deepEqual(plan.argv, ["node", "--test", "tests/js"]);
  });

  test("pytest keeps the folder, whatever its file_pattern", () => {
    const root = repoWith(["tests/js/test_a.py"]);

    const [plan] = fullSuitePlans(config({ command: "pytest", file_pattern: "test_*.py" }), root);

    assert.deepEqual(plan.argv, ["pytest", "tests/js"]);
  });

  test("each lint command runs after the tests, as part of the full suite", () => {
    const root = repoWith(["tests/js/test_a.py"]);

    const plans = fullSuitePlans({ ...config({ command: "pytest" }), lint_commands: ["uv run ruff check .", "uv run ruff format --check ."] }, root);

    assert.deepEqual(plans.map(({ runner, argv }) => ({ runner, argv })), [
      { runner: "r", argv: ["pytest", "tests/js"] },
      { runner: "lint", argv: ["uv", "run", "ruff", "check", "."] },
      { runner: "lint", argv: ["uv", "run", "ruff", "format", "--check", "."] },
    ]);
  });

  test("lint_commands that is not a list of commands is refused, naming the field", () => {
    const root = repoWith(["tests/js/test_a.py"]);

    for (const bad of ["ruff check .", [], [""], ["   "], [3]]) {
      assert.throws(() => fullSuitePlans({ ...config({ command: "pytest" }), lint_commands: bad }, root), (e) => e instanceof TestRunRefused && /lint_commands/.test(e.message), JSON.stringify(bad));
    }
  });
});

describe("a failed run, in words", () => {
  const run = (over) => ({ runner: "js", argv: [], exitCode: 1, signal: null, timedOut: false, durationMs: 10, excerpt: "boom", excerptTruncated: false, ...over });

  test("a run that timed out says so by name, with its limit and how long it ran", () => {
    const text = failedRunsText([run({ exitCode: null, signal: "SIGKILL", timedOut: true, limitSeconds: 540, durationMs: 540_123 })]);

    assert.match(text, /runner js timed out: pb stopped it at its 540s limit \(timeout_seconds\) after 540s/, text);
  });

  test("a test's run names the test", () => {
    const text = failedRunsText([run({ timedOut: true, limitSeconds: 10, durationMs: 9_600 })], [{ test_id: "t9", test_function: "f9", test_file: "tests/a.mjs" }]);

    assert.match(text, /test t9 \(f9 in tests\/a\.mjs\) timed out: pb stopped it at its 10s limit \(timeout_seconds\) after 10s/, text);
  });

  test("a failing lint run is named as the lint check it ran", () => {
    const text = failedRunsText([run({ runner: "lint", argv: ["uv", "run", "ruff", "check", "."], excerpt: "E501 line too long" })]);

    assert.match(text, /^lint check `uv run ruff check \.` failed with exit code 1\. Its output:\nE501 line too long$/, text);
  });

  test("a passing run is not named", () => {
    assert.equal(failedRunsText([run({ exitCode: 0 })]), "");
  });

  test("pytest's exit 5 is told as no test collected", () => {
    const text = failedRunsText([run({ runner: "py", argv: ["uv", "run", "pytest", "tests/test_a.py::test_x"], exitCode: 5 })]);

    assert.match(text, /runner py collected no test \(pytest exit code 5\)/, text);
  });
});

// Which files a runner counts as its tests.
describe("the test files of each runner", () => {
  const two = { runners: { py: { command: "uv run pytest", test_directory: "tests", file_pattern: "test_*.py", run_args: ["-v"] }, node: { command: "node --test", test_directory: "tests/js", file_pattern: "*.test.mjs", run_args: [] } }, default_runner: "py" };

  test("isTestFileOf says which files a runner counts as tests", () => {
    const isTest = isTestFileOf(two);
    assert.equal(isTest("tests/js/a.test.mjs"), true);
    assert.equal(isTest("tests/js/helper.mjs"), false);
    assert.equal(isTest("tests/helpers/test_x.py"), true);
  });
});

// The slow tier (human, 2026-12-13): a runner's full_env is set only on the full suite (task end, publish, pb test --full,
// the baseline), so a project can keep its slowest tests out of the suite pb runs at every step. Full is the default
// tier: a caller that forgets the tier runs more, never less.
describe("the full-only environment of a runner", () => {
  const slow = (over = {}) => config({ command: "pytest", full_env: { PB_SLOW: "1" }, ...over });

  test("the full suite sets a runner's full_env", () => {
    const [plan] = fullSuitePlans(slow(), repoWith([]), "full");

    assert.deepEqual(plan.env, { PB_SLOW: "1" });
  });

  test("the full suite is the default tier", () => {
    const [plan] = fullSuitePlans(slow(), repoWith([]));

    assert.deepEqual(plan.env, { PB_SLOW: "1" });
  });

  test("the step tier leaves full_env out", () => {
    const [plan] = fullSuitePlans(slow(), repoWith([]), "step");

    assert.equal(plan.env, undefined);
  });

  test("a runner with no full_env runs the same in both tiers", () => {
    const root = repoWith([]);

    assert.deepEqual(fullSuitePlans(config({ command: "pytest" }), root, "step"), fullSuitePlans(config({ command: "pytest" }), root, "full"));
  });

  test("an unknown tier is refused, so a typo never runs a smaller suite", () => {
    assert.throws(() => fullSuitePlans(slow(), repoWith([]), "quick"), TestRunRefused);
  });

  for (const [what, value] of [["a list", ["PB_SLOW=1"]], ["a string", "PB_SLOW=1"], ["a value that is not a string", { PB_SLOW: 1 }], ["a name with =", { "A=B": "1" }]]) {
    test(`full_env as ${what} is refused`, () => {
      assert.throws(() => fullSuitePlans(slow({ full_env: value }), repoWith([])), (e) => e instanceof TestRunRefused && /full_env/.test(e.message));
    });
  }

  test("a run gets the plan's env on top of the caller's", async () => {
    const argv = [process.execPath, "-e", "console.log(`slow=${process.env.PB_FULL_ONLY_PROBE} home=${process.env.HOME === undefined ? 'no' : 'yes'}`)"];

    const run = await runPlan({ runner: "r", argv, timeoutMs: 30_000, env: { PB_FULL_ONLY_PROBE: "1" } }, process.cwd());

    assert.match(run.excerpt, /slow=1 home=yes/);
  });

  test("a plan's env never sets pb's own settings in the project's run", async () => {
    const argv = [process.execPath, "-e", "console.log(`job=${process.env.PB_JOB_DONE ?? 'unset'}`)"];

    const run = await runPlan({ runner: "r", argv, timeoutMs: 30_000, env: { PB_JOB_DONE: "/tmp/x" } }, process.cwd());

    assert.match(run.excerpt, /job=unset/);
  });
});
