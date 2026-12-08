// pb's own checks against this repo's real runners: pytest, node --test and the mod runner (cli/mod-test-one.mjs over
// `claude plugin test`), in the call forms pb hands them for a real change to cli/pb.mjs and shared-node/. Every fake
// runner in the other tests took a list of files, so #139's check shipped calling the mod runner with fifty files, which
// it reads as a file and a test name; pb's own build hit it on its first GREEN that touched cli/ (2026-12-05). This test
// runs each runner for real, in the form pb picks, so a form a real runner does not take fails here first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { codeDependentTestFiles, dependentTestFiles, enumeratingTests, suiteWrappers } from "../../shared-node/dependents.mjs";
import { definesTests, filePlans, fullSuitePlans, isTestFileOf, namedTestPlans, ranNoTestIn, runPlan, runnerIdOfFile, testPlan, testSideFiles } from "../../shared-node/test-run.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");

// This repo's runners, as its .pairingbuddy/test-config.json names them, with in-repo commands.
const CONFIG = {
  source_directory: ".",
  default_runner: "pytest",
  runners: {
    pytest: { name: "pytest", command: "uv run --extra dev pytest", test_directory: "tests", file_pattern: "test_*.py", run_args: ["-q"], selector_template: ["{test_file}::{test_function}"] },
    mod: { name: "mod", command: "node cli/mod-test-one.mjs", test_directory: "mod", file_pattern: "*.test.tsx", run_args: [], selector_template: ["{test_file}", "{test_function}"] },
    node: { name: "node", command: "node --test", test_directory: "tests/js", file_pattern: "*.test.mjs", run_args: [], selector_template: ["--test-name-pattern=^{test_function}$", "{test_file}"] },
  },
};

const CHANGED = ["cli/pb.mjs", "shared-node/labels.mjs"];

function reached() {
  const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter((file) => /\.(?:[cm]?[jt]sx?|py)$/.test(file));
  const readText = (file) => {
    try {
      return statSync(join(ROOT, file)).size <= 1024 * 1024 ? readFileSync(join(ROOT, file), "utf8") : "";
    } catch {
      return "";
    }
  };
  return { ...codeDependentTestFiles({ changed: CHANGED, files, readText, isTestFile: isTestFileOf(CONFIG) }), readText };
}

const hasClaude = () => spawnSync("claude", ["--version"], { encoding: "utf8" }).status === 0;

test("a change to cli/pb.mjs reaches tests of all three runners, and each gets a form it takes", () => {
  const { full, files } = reached();
  assert.equal(full, false);
  const by = (dir) => files.filter((file) => file.startsWith(dir));
  assert.ok(by("mod/").length > 1, "mod tests use the code");
  assert.ok(by("tests/js/").length > 1, "node tests use the code");
  assert.ok(files.some((file) => file.endsWith(".py")), "pytest tests use the code");
  const plans = Object.fromEntries(filePlans(CONFIG, files, ROOT).map((plan) => [plan.runner, plan.argv]));
  const modWhole = fullSuitePlans(CONFIG, ROOT).find(({ runner }) => runner === "mod").argv;
  assert.deepEqual(plans.mod, modWhole, "the mod runner takes a file and a name, so its many files run as its whole run");
  for (const [runner, argv] of Object.entries(plans)) {
    const words = argv.slice(CONFIG.runners[runner].command.split(" ").length);
    if (runner !== "mod") assert.ok(words.length > 1, `${runner} takes its files in one run`);
  }
});

// Bounded: two reached files per runner, so the check stays a check. The mod runner's whole run is the real
// `claude plugin test .`; without claude on PATH that part cannot run here, and says so.
test("each real runner, called in pb's form for files the change reaches, runs their tests and passes", async (t) => {
  const { files, readText } = reached();
  const light = [
    ...files.filter((file) => /^tests\/test_[^/]+\.py$/.test(file)).slice(0, 2),
    ...["tests/js/stop-code-plain-names.test.mjs", "tests/js/plain-names.test.mjs"].filter((file) => files.includes(file)),
    ...files.filter((file) => file.startsWith("mod/")).slice(0, 2),
  ];
  const plans = filePlans(CONFIG, light, ROOT);
  for (const plan of plans) {
    if (plan.runner === "mod" && !hasClaude()) {
      t.diagnostic("claude is not on PATH: the mod runner's whole run is not checked here");
      continue;
    }
    const run = await runPlan({ ...plan, timeoutMs: 540_000 }, ROOT);
    const said = `${plan.argv.join(" ")} exited ${run.exitCode}:\n${run.excerpt.slice(-1500)}`;
    assert.doesNotMatch(run.excerpt, /no test named/, `pb called ${plan.runner} in a form it does not take: ${said}`);
    assert.equal(run.timedOut, false, said);
    assert.equal(run.exitCode, 0, said);
    assert.equal(ranNoTestIn(run, (file) => definesTests(readText(file))), null, said);
  }
});

// A new test file in tests/js is checked by the pytest test that lists that folder against JS_TEST_FILES, the guard that
// caught pb's own build leaving tests/js/reports-kept-tap.test.mjs unlisted only at its end (2026-12-07). pb finds it,
// selects its one test in the form pytest takes, and that run passes on this repo as it stands (every file is listed).
test("a new tests/js file reaches the suite-list guard, and pytest runs that one test in pb's form", async () => {
  const readText = (file) => {
    try {
      return readFileSync(join(ROOT, file), "utf8");
    } catch {
      return "";
    }
  };
  const guards = enumeratingTests({ added: ["tests/js/zz-brand-new.test.mjs"], files: testSideFiles(CONFIG, ROOT), readText, isTestFile: isTestFileOf(CONFIG) });
  assert.deepEqual(guards, [{ file: "tests/test_js_suite.py", tests: ["test_every_js_test_file_is_listed"] }]);
  const plan = testPlan(CONFIG, { test_id: "guard", runner_id: runnerIdOfFile(CONFIG, guards[0].file), test_file: guards[0].file, test_function: guards[0].tests[0] });
  const run = await runPlan({ ...plan, timeoutMs: 300_000 }, ROOT);
  const said = `${plan.argv.join(" ")} exited ${run.exitCode}:\n${run.excerpt.slice(-1500)}`;
  assert.equal(run.exitCode, 0, said);
  assert.match(run.excerpt, /1 passed/, said);
});

// A step that touches tests/js_suite.py reached tests/test_js_suite.py, whose shard tests rerun the whole JS suite: about
// 7 minutes on this repo (measured 2026-12-08: 423 s before, 4 s after). pb finds the shard test a suite wrapper and runs
// the file's other tests by name, in one pytest call that passes here.
test("a change to tests/js_suite.py runs tests/test_js_suite.py without its shard tests, by name, in seconds", async () => {
  const readText = (file) => {
    try {
      return readFileSync(join(ROOT, file), "utf8");
    } catch {
      return "";
    }
  };
  const isTestFile = isTestFileOf(CONFIG);
  const { files } = dependentTestFiles({ changed: ["tests/js_suite.py"], files: testSideFiles(CONFIG, ROOT), readText, isTestFile });
  assert.ok(files.includes("tests/test_js_suite.py"), JSON.stringify(files));
  assert.ok(files.length < 10, `the change reaches only what uses the list: ${JSON.stringify(files)}`);
  const all = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { cwd: ROOT, encoding: "utf8" }).split("\n");
  const { tests, wrappers } = suiteWrappers({ file: "tests/test_js_suite.py", files: all, readText, isTestFile });
  assert.deepEqual(wrappers, ["test_listed_js_files_pass"]);
  const plans = namedTestPlans(CONFIG, "tests/test_js_suite.py", tests.filter((name) => !wrappers.includes(name)));
  assert.equal(plans.length, 1, "pytest takes every named test in one call");
  const started = Date.now();
  const run = await runPlan({ ...plans[0], timeoutMs: 300_000 }, ROOT);
  const said = `${plans[0].argv.join(" ")} exited ${run.exitCode}:\n${run.excerpt.slice(-1500)}`;
  assert.equal(run.exitCode, 0, said);
  assert.doesNotMatch(run.excerpt, /test_listed_js_files_pass/, said);
  assert.ok(Date.now() - started < 120_000, `it took ${Math.round((Date.now() - started) / 1000)} s`);
});
