// What a step inside the build runs before its commit (human, 2026-12-17: "run a subset of tests each cycle, as needed,
// like all the unit tests in the file we are touching ... But the full thing, that's nuts"). A fix, a docs update and a
// refactoring step run the test files the task touched and the test files of the files the step changed, found by name
// or by the project's related_tests; never the whole suite, and a runner's full_env only for the files that need it. Only when the step changed code
// pb finds no test for, and nothing else is there to run, does it run each runner's fast tier, and the record says so.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { TestRunRefused, narrowPlans } from "../../shared-node/test-run.mjs";
import { relatedTestFiles, testSubject } from "../../shared-node/related-tests.mjs";
import { reusableFull } from "../../shared-node/full-suite.mjs";

const PY = { command: "pytest", test_directory: "tests", file_pattern: "test_*.py", run_args: ["-q"] };
const config = (runners = { py: PY }, over = {}) => ({ runners, default_runner: Object.keys(runners)[0], ...over });
const argvs = ({ plans }) => plans.map(({ argv }) => argv);

describe("the test files a step's change reaches", () => {
  const REPO = ["src/shop/user.py", "src/shop/order.py", "tests/test_user.py", "tests/test_order.py", "tests/test_cart.py", "README.md"];

  test("a changed source file runs its same-named test file, and no other", () => {
    const run = narrowPlans(config(), { changed: ["src/shop/user.py"], touched: [], repoFiles: REPO });

    assert.deepEqual(argvs(run), [["pytest", "tests/test_user.py", "-q"]]);
    assert.deepEqual(run.narrow.files, ["tests/test_user.py"]);
  });

  test("the test files the task touched run with them", () => {
    const run = narrowPlans(config(), { changed: ["src/shop/user.py"], touched: ["tests/test_cart.py", "src/shop/order.py"], repoFiles: REPO });

    assert.deepEqual(argvs(run), [["pytest", "tests/test_cart.py", "tests/test_user.py", "-q"]]);
  });

  test("a test file the step changed runs", () => {
    const run = narrowPlans(config(), { changed: ["tests/test_order.py"], touched: [], repoFiles: REPO });

    assert.deepEqual(argvs(run), [["pytest", "tests/test_order.py", "-q"]]);
  });

  test("a test file no longer in the repo is not run", () => {
    const run = narrowPlans(config(), { changed: ["src/shop/user.py"], touched: ["tests/test_gone.py"], repoFiles: REPO });

    assert.deepEqual(run.narrow.files, ["tests/test_user.py"]);
  });

  test("a runner's full_env is never set on a step's run", () => {
    const run = narrowPlans(config({ py: { ...PY, full_env: { PB_SLOW: "1" } } }), { changed: ["src/shop/user.py"], touched: [], repoFiles: REPO });

    assert.equal(run.plans[0].env, undefined);
  });

  // Live (2026-12-27): a fix that touched a file whose tests need the full tier ran them without it; they skipped, and
  // pb read "ran no test" as no pass and rolled the fix back, every time. Such a file runs in its full tier, as at RED.
  test("a test file the runner's full_test_files names runs on its own under the runner's full_env, marked for its full setup", () => {
    const runner = { ...PY, full_env: { NEEDS_SERVICE: "1" }, full_test_files: ["tests/test_user.py"] };

    const run = narrowPlans(config({ py: runner }), { changed: ["src/shop/user.py"], touched: ["tests/test_cart.py"], repoFiles: REPO });

    assert.deepEqual(run.plans.map(({ argv, env, fullTier }) => [argv, env, fullTier]), [
      [["pytest", "tests/test_cart.py", "-q"], undefined, undefined],
      [["pytest", "tests/test_user.py", "-q"], { NEEDS_SERVICE: "1" }, "py"],
    ]);
  });

  test("the project's related_tests maps a source to tests its name does not give", () => {
    const repo = ["lib/billing/invoice.rb", "spec/billing/invoice_behaviour.rb", "spec/other_behaviour.rb"];
    const rspec = { rspec: { command: "rspec", test_directory: "spec", file_pattern: "*_behaviour.rb", run_args: [] } };

    const run = narrowPlans(config(rspec, { related_tests: [{ source: "lib/**/*.rb", tests: ["spec/{dir}/{stem}_behaviour.rb"] }] }), { changed: ["lib/billing/invoice.rb"], touched: [], repoFiles: repo });

    assert.deepEqual(argvs(run), [["rspec", "spec/billing/invoice_behaviour.rb"]]);
  });

  test("related_tests that is not a list of source and tests globs is refused, naming the field", () => {
    for (const bad of ["src/*", [{ source: "src/*" }], [{ source: "", tests: ["t"] }], [{ source: "src/*", tests: [] }], [{ source: "src/*", tests: [3] }]]) {
      assert.throws(() => narrowPlans(config(config().runners, { related_tests: bad }), { changed: [], touched: [], repoFiles: REPO }), (e) => e instanceof TestRunRefused && /related_tests/.test(e.message), JSON.stringify(bad));
    }
  });
});

describe("the name a test file gives its subject", () => {
  for (const [file, subject] of [
    ["tests/test_user.py", "user"],
    ["tests/user_test.py", "user"],
    ["pkg/user_test.go", "user"],
    ["web/user.test.ts", "user"],
    ["web/user.spec.jsx", "user"],
    ["src/test/UserTest.java", "user"],
    ["src/test/UserTests.cs", "user"],
    ["spec/user_spec.rb", "user"],
    ["tests/js/narrow-tests.test.mjs", "narrow-tests"],
  ]) {
    test(`${file} tests ${subject}`, () => {
      assert.equal(testSubject(file), subject);
    });
  }
});

describe("what a step runs when pb cannot narrow", () => {
  const REPO = ["app/core.py", "tests/test_user.py", "docs/guide.md"];

  test("code with no test found, and nothing else to run, runs each runner's fast tier, and the record says why", () => {
    const run = narrowPlans(config({ py: { ...PY, full_env: { PB_SLOW: "1" } } }), { changed: ["app/core.py"], touched: [], repoFiles: REPO, root: "/nowhere" });

    assert.deepEqual(argvs(run), [["pytest", "tests", "-q"]]);
    assert.equal(run.plans[0].env, undefined, "the fast tier: never full_env");
    assert.deepEqual(run.narrow.unmapped, ["app/core.py"]);
    assert.match(run.narrow.fallback, /no test file for app\/core\.py/);
  });

  test("code with no test found runs the task's test files when there are some, and names the file it could not map", () => {
    const run = narrowPlans(config(), { changed: ["app/core.py"], touched: ["tests/test_user.py"], repoFiles: REPO });

    assert.deepEqual(argvs(run), [["pytest", "tests/test_user.py", "-q"]]);
    assert.deepEqual(run.narrow.unmapped, ["app/core.py"]);
    assert.equal(run.narrow.fallback, undefined);
  });

  test("a docs change with no test runs nothing: the full suite at the task's end covers it", () => {
    const run = narrowPlans(config(), { changed: ["docs/guide.md"], touched: [], repoFiles: REPO });

    assert.deepEqual(run.plans, []);
    assert.deepEqual(run.narrow.unmapped, []);
  });

  test("a runner that takes no files (files_form suite) runs its fast tier whole, and the record says so", () => {
    const run = narrowPlans(config({ py: { ...PY, files_form: "suite" } }), { changed: ["tests/test_user.py"], touched: [], repoFiles: REPO });

    assert.deepEqual(argvs(run), [["pytest", "tests", "-q"]]);
    assert.match(run.narrow.notes.join(" "), /runner py takes no test files/);
  });

  test("a runner that takes one file per run (files_form file) runs each file on its own", () => {
    const repo = ["tests/test_a.py", "tests/test_b.py"];

    const run = narrowPlans(config({ py: { ...PY, files_form: "file" } }), { changed: repo, touched: [], repoFiles: repo });

    assert.deepEqual(argvs(run), [["pytest", "tests/test_a.py", "-q"], ["pytest", "tests/test_b.py", "-q"]]);
  });

  test("go runs the packages of the files, not its whole folder", () => {
    const repo = ["pkg/cart/cart.go", "pkg/cart/cart_test.go", "pkg/user/user_test.go"];
    const go = { go: { command: "go test", test_directory: ".", file_pattern: "*_test.go", run_args: [] } };

    const run = narrowPlans(config(go), { changed: ["pkg/cart/cart.go"], touched: [], repoFiles: repo });

    assert.deepEqual(argvs(run), [["go", "test", "./pkg/cart"]]);
  });
});

describe("the lint a step runs", () => {
  const REPO = ["src/user.py", "tests/test_user.py", "README.md"];

  test("each lint_changed_commands entry checks the files the step changed; a whole-repo check it covers runs no second time", () => {
    const run = narrowPlans(config(config().runners, { lint_commands: ["ruff check ."], lint_changed_commands: ["ruff check", "ruff format --check"] }), { changed: ["src/user.py", "README.md"], touched: [], repoFiles: REPO });

    assert.deepEqual(run.plans.filter(({ runner }) => runner === "lint").map(({ argv }) => argv), [["ruff", "check", "src/user.py", "README.md"], ["ruff", "format", "--check", "src/user.py", "README.md"]]);
  });

  // A fix that breaks the type check is never kept (a fix that broke a fixture's types was committed, and the next start
  // stopped on it): every final check the step's change can affect runs before its commit, not only the tests.
  test("a whole-repo check no lint_changed_commands entry covers (a type check) runs whole before the commit", () => {
    const run = narrowPlans(config(config().runners, { lint_commands: ["npx tsc --noEmit", "ruff check ."], lint_changed_commands: ["ruff check"] }), { changed: ["src/user.py"], touched: [], repoFiles: REPO });

    assert.deepEqual(run.plans.filter(({ runner }) => runner === "lint").map(({ argv }) => argv), [["ruff", "check", "src/user.py"], ["npx", "tsc", "--noEmit"]]);
  });

  test("with no lint_changed_commands a step runs every lint_commands check whole", () => {
    const run = narrowPlans(config(config().runners, { lint_commands: ["npm run typecheck", "ruff check ."] }), { changed: ["src/user.py"], touched: [], repoFiles: REPO });

    assert.deepEqual(run.plans.filter(({ runner }) => runner === "lint").map(({ argv }) => argv), [["npm", "run", "typecheck"], ["ruff", "check", "."]]);
  });

  test("a changed file that was deleted is not handed to lint", () => {
    const run = narrowPlans(config(config().runners, { lint_changed_commands: ["ruff check"] }), { changed: ["src/gone.py", "src/user.py"], touched: [], repoFiles: REPO });

    assert.deepEqual(run.plans.find(({ runner }) => runner === "lint").argv, ["ruff", "check", "src/user.py"]);
  });

  test("lint_changed_commands that is not a list of commands is refused, naming the field", () => {
    for (const bad of ["ruff check", [], [""], [3]]) {
      assert.throws(() => narrowPlans(config(config().runners, { lint_changed_commands: bad }), { changed: [], touched: [], repoFiles: REPO }), (e) => e instanceof TestRunRefused && /lint_changed_commands/.test(e.message), JSON.stringify(bad));
    }
  });
});

describe("relatedTestFiles, the rule alone", () => {
  const isTest = (path) => /(^|\/)test_[^/]*\.py$/.test(path);

  test("a source with a test of its name and one without: the found one runs, the other is unmapped", () => {
    const found = relatedTestFiles({ changed: ["a/user.py", "a/core.py"], touched: [], repoFiles: ["tests/test_user.py", "a/user.py", "a/core.py"], isTest });

    assert.deepEqual(found, { files: ["tests/test_user.py"], unmapped: ["a/core.py"] });
  });

  test("a test of the same name in another runner's folder is still a test of it", () => {
    const found = relatedTestFiles({ changed: ["a/user.py"], touched: [], repoFiles: ["tests/test_user.py", "tests/deep/test_user.py"], isTest });

    assert.deepEqual(found.files, ["tests/deep/test_user.py", "tests/test_user.py"]);
  });
});

// The family: a full suite pb already ran on this very tree, under this config, is not run again (the safety net's end
// after fixes and docs that changed nothing, the refactoring scope's suite right after the baseline). Under this config is
// under the inputs a stored suite is a fact for (auto-loop.mjs parkInputs: the guidance, the config, pb's build).
describe("a full suite on a tree it already ran on", () => {
  const AT = { tree: "t1", inputs: "i1" };
  const full = (over = {}) => ({ key: "full", passed: true, tree: "t1", inputs: "i1", stage: "code-safety-net", attempt: 1, runs: [], ...over });
  const baseline = (over = {}) => ({ passed: false, tree: "t1", inputs: "i1", stage: "intake", attempt: 1, runs: [{ runner: "py", exitCode: 1, failures: ["FAILED t::old"] }], ...over });

  test("a passing full run of this tree and config stands", () => {
    assert.deepEqual(reusableFull({ full: full() }, AT), { from: "full", record: full() });
  });

  test("a failing one runs again", () => {
    assert.equal(reusableFull({ full: full({ passed: false }) }, AT), null);
  });

  test("one of another tree, or other inputs, or with no tree, runs again", () => {
    for (const other of [{ tree: "t2" }, { inputs: "i2" }, { tree: undefined }, { inputs: undefined }]) {
      assert.equal(reusableFull({ full: full(other) }, AT), null, JSON.stringify(other));
    }
  });

  test("the baseline of this tree and config stands for it, whatever it found failing, for the caller to judge", () => {
    assert.deepEqual(reusableFull({ baseline: baseline() }, AT), { from: "baseline", record: baseline() });
  });

  test("a tree pb cannot read never stands", () => {
    assert.equal(reusableFull({ full: full({ tree: null }) }, { tree: null, inputs: "i1" }), null);
  });
});
