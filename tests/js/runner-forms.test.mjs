// How pb hands a runner a test file. The live case, 2026-12-05 (Task 115d2): pb ran the mod runner as
// `node mod-test-one.mjs mod/a.test.tsx mod/b.test.tsx ...`. That runner takes one file and a test name, so it read the
// second file as a test name and failed with "no test named ...". pb now hands a runner one test, one test's own file, or
// its whole run, each in a form it takes: what its selector_template says of its words, or its files_form.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { TestRunRefused, failedRunsText, filesForm, fullSuitePlans, ownFilePlan, passBudget, runPlan, runPlans, selectedPlans, settledRuns, testPlan } from "../../shared-node/test-run.mjs";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const runner = (extra) => ({ name: "r", command: "run-tests", test_directory: "tests", file_pattern: "*.test.x", run_args: [], ...extra });
const config = (runners) => ({ source_directory: ".", runners, default_runner: Object.keys(runners)[0] });

// This repo's own runners, as its test-config.json names them, with in-repo commands.
const PYTEST = runner({ command: "uv run --extra dev pytest", test_directory: "tests", file_pattern: "test_*.py", run_args: ["-v"], selector_template: ["{test_file}::{test_function}"] });
const MOD = runner({ command: "node cli/mod-test-one.mjs", test_directory: "mod", file_pattern: "*.test.tsx", selector_template: ["{test_file}", "{test_function}"] });
const NODE = runner({ command: "node --test", test_directory: "tests/js", file_pattern: "*.test.mjs", selector_template: ["--test-name-pattern=^{test_function}$", "{test_file}"] });

test("a runner's files form is read from its selector_template", () => {
  assert.equal(filesForm(PYTEST), "list", "pytest joins file and name in one word: its words are files");
  assert.equal(filesForm(NODE), "list", "the name goes in a flag: the bare words are files");
  assert.equal(filesForm(MOD), "pair", "a file and a name as two bare words: the second word is a name");
  assert.equal(filesForm(runner({ selector_template: ["{test_file}", "-t", "{test_function}"] })), "list", "vitest/jest -t: the name is a flag's value");
  assert.equal(filesForm(runner({ selector_template: ["-run", "^{test_function}$"] })), "list", "a name in a flag's value leaves the files free");
  assert.equal(filesForm(runner({ selector_template: ["{test_function}"] })), "suite", "a bare name and no file: no word is free for files");
  assert.equal(filesForm(runner({})), "list", "no template: the runner names files only");
});

test("files_form in test-config.json overrides what the template says", () => {
  assert.equal(filesForm(runner({ selector_template: ["{test_file}", "{test_function}"], files_form: "list" })), "list");
  assert.equal(filesForm(runner({ files_form: "file" })), "file");
  assert.equal(filesForm(runner({ files_form: "suite" })), "suite");
  assert.throws(() => ownFilePlan(config({ r: runner({ files_form: "many" }) }), { runner_id: "r", test_file: "tests/a.test.x" }), TestRunRefused);
});

// Live, 2026-12-22: a test named with `*` and `()` went unescaped into a -t regex, matched nothing, and a passing test
// read "not built" 12 times. A name in a pattern flag's value is escaped; a name the runner reads literally is not.
test("a test name goes into its runner's selector in the form that runner reads it", () => {
  const name = "sums (a + b) * 2 [ok]? .|$^";
  const words = (r) => testPlan(config({ r }), { runner_id: "r", test_id: "t", test_file: "tests/a.test.x", test_function: name }).argv;
  const escaped = String.raw`sums \(a \+ b\) \* 2 \[ok\]\? \.\|\$\^`;
  assert.deepEqual(words(runner({ selector_template: ["{test_file}", "-t", "{test_function}"] })), ["run-tests", "tests/a.test.x", "-t", escaped], "vitest/jest -t takes a regex");
  assert.deepEqual(words(NODE), ["node", "--test", `--test-name-pattern=^${escaped}$`, "tests/a.test.x"], "node's pattern flag takes a regex");
  assert.deepEqual(words(runner({ selector_template: ["-run", "^{test_function}$"] })), ["run-tests", "-run", `^${escaped}$`], "go -run takes a regex");
  assert.deepEqual(words(MOD), ["node", "cli/mod-test-one.mjs", "tests/a.test.x", name], "a bare name word is read literally");
  assert.deepEqual(words(runner({ selector_template: ["{test_file}::{test_function}"] })), ["run-tests", `tests/a.test.x::${name}`], "a pytest node id is read literally");
});

// A test's own file: what pb runs when a run of the test alone cannot be read.
const ownFile = (cfg, id, file) => ownFilePlan(cfg, { runner_id: id, test_file: file }).argv;

test("a test's own file runs alone, in the form each runner takes; a suite-form runner runs whole", () => {
  assert.deepEqual(ownFile(config({ mod: MOD }), "mod", "mod/a.test.tsx"), ["node", "cli/mod-test-one.mjs", "mod/a.test.tsx"], "a pair-form runner gets the file, and nothing in its name slot");
  assert.deepEqual(ownFile(config({ r: runner({ files_form: "file" }) }), "r", "tests/a.test.x"), ["run-tests", "tests/a.test.x"]);
  assert.deepEqual(ownFile(config({ r: runner({ files_form: "suite" }) }), "r", "tests/a.test.x"), ["run-tests", "tests"]);
  assert.deepEqual(ownFile(config({ pytest: PYTEST }), "pytest", "tests/test_a.py"), ["uv", "run", "--extra", "dev", "pytest", "tests/test_a.py", "-v"], "run_args after the file");
  assert.deepEqual(ownFile(config({ node: NODE }), "node", "tests/js/a.test.mjs"), ["node", "--test", "tests/js/a.test.mjs"]);
});

test("the selected tests of a pair-form runner run one by one, never as one argv of every file and name", () => {
  const dir = mkdtempSync(join(tmpdir(), "pb-forms-"));
  const artifacts = join(dir, ".pairingbuddy", "run", "task", "artifacts");
  mkdirSync(artifacts, { recursive: true });
  const key = "code-tdd.create-test-placeholders.-.r1.a1";
  const row = (id, file) => ({ test_id: id, test_case_id: id, scenario_id: "s1", runner_id: "mod", test_file: file, test_function: id });
  writeFileSync(join(artifacts, `${key}.json`), JSON.stringify({ pb_key: key, tests: [row("t0", "mod/a.test.tsx"), row("t1", "mod/b.test.tsx")] }));
  const { plans } = selectedPlans(config({ mod: MOD }), dir, { stage: { name: "code-tdd", attempt: 1 }, stages: [], tests: {} });
  assert.deepEqual(plans.map(({ argv }) => argv), [["node", "cli/mod-test-one.mjs", "mod/a.test.tsx", "t0"], ["node", "cli/mod-test-one.mjs", "mod/b.test.tsx", "t1"]]);
});

test("a mod suite's failing row is read as a failing test", async () => {
  const lines = ["mod/a.test.tsx:", "(pass) shows the band [12.3ms]", "(fail) hides the band [4.1ms]", " 1 pass", " 1 fail"];
  const run = await runPlan({ runner: "mod", argv: [process.execPath, "-e", `console.log(${JSON.stringify(lines.join("\n"))}); process.exit(1)`], timeoutMs: 30_000 }, process.cwd());
  assert.deepEqual(run.failures, ["(fail) hides the band"]);
});

test("a mod failure line names its test without the reporter's mark, as the flaky list shows it", async () => {
  const { flakyTestName } = await import("../../shared-node/flaky.mjs");
  assert.equal(flakyTestName("(fail) hides the band"), "hides the band");
});

// A monorepo's runners (several packages, several tools), named generically: each gets the form its own words say.
test("a monorepo's runners each get their own form", () => {
  const cfg = config({
    web: runner({ command: "pnpm --filter web exec vitest run", test_directory: "apps/web", file_pattern: "*.test.ts", selector_template: ["{test_file}", "-t", "{test_function}"] }),
    api: runner({ command: "uv run pytest", test_directory: "services/api/tests", file_pattern: "test_*.py", run_args: ["-m", "not slow"], selector_template: ["{test_file}::{test_function}"] }),
    e2e: runner({ command: "npx playwright test", test_directory: "e2e", file_pattern: "*.spec.ts", selector_template: ["{test_file}", "--grep", "{test_function}"] }),
    tool: runner({ command: "scripts/test-one.sh", test_directory: "tools", file_pattern: "*_test.sh", selector_template: ["{test_file}", "{test_function}"] }),
  });
  assert.deepEqual(ownFile(cfg, "web", "apps/web/a.test.ts"), ["pnpm", "--filter", "web", "exec", "vitest", "run", "apps/web/a.test.ts"]);
  assert.deepEqual(ownFile(cfg, "api", "services/api/tests/test_a.py"), ["uv", "run", "pytest", "services/api/tests/test_a.py", "-m", "not slow"]);
  assert.deepEqual(ownFile(cfg, "e2e", "e2e/a.spec.ts"), ["npx", "playwright", "test", "e2e/a.spec.ts"]);
  assert.deepEqual(ownFile(cfg, "tool", "tools/a_test.sh"), ["scripts/test-one.sh", "tools/a_test.sh"], "a file-and-name script gets its one file");
});

// A runner whose files or tests run one at a time once gave each its own limit, so a pass could run files x 900s. The runs
// of one runner in one pass share its timeout_seconds: the pass is bounded by it, as a whole run of the runner is.
describe("the runs of one runner in one pass share its limit", () => {
  const plan = (runnerId, file, timeoutMs = 10_000) => ({ runner: runnerId, argv: ["run", file], failureCodes: [1], timeoutMs });
  // A run that takes `takes` ms, or is stopped at the limit it was given.
  const fakeRun = (takes) => {
    const given = [];
    const run = async (p) => {
      given.push(p.timeoutMs);
      const timedOut = p.timeoutMs < takes;
      return { runner: p.runner, argv: p.argv, exitCode: timedOut ? null : 0, signal: timedOut ? "SIGKILL" : null, timedOut, limitSeconds: (p.sharedLimitMs ?? p.timeoutMs) / 1000, ...(p.sharedRuns === undefined ? {} : { sharedRuns: p.sharedRuns }), durationMs: Math.min(takes, p.timeoutMs), excerpt: "" };
    };
    return { run, given };
  };

  test("each run gets what the runs before it left, and the one that reaches the limit is stopped there", async () => {
    const { run, given } = fakeRun(4000);

    const runs = await runPlans([plan("x", "a"), plan("x", "b"), plan("x", "c")], "/", run);

    assert.deepEqual(given, [10_000, 6000, 2000]);
    assert.deepEqual(runs.map((r) => r.timedOut), [false, false, true]);
    assert.equal(runs[2].limitSeconds, 10);
    assert.match(failedRunsText(runs), /^runner x timed out: pb stopped it at its 10s limit \(timeout_seconds\), shared by the 3 runs of its runner in this pass, after 2s/);
  });

  test("a run with nothing left is not started, and reads as timed out like any run stopped at its limit", async () => {
    const { run, given } = fakeRun(6000);

    const runs = await runPlans([plan("x", "a"), plan("x", "b"), plan("x", "c")], "/", run);

    assert.deepEqual(given, [10_000, 4000]);
    assert.deepEqual(runs[2], { runner: "x", argv: ["run", "c"], exitCode: null, signal: null, timedOut: true, notStarted: true, limitSeconds: 10, sharedRuns: 3, durationMs: 0, excerpt: "", excerptTruncated: false });
    assert.match(failedRunsText([runs[2]]), /runner x timed out: pb did not start it: the 3 runs of its runner in this pass share its 10s limit \(timeout_seconds\), and the runs before it used it up/);
  });

  test("runs of different runners, a runner's single run, and each lint command keep their own limit", async () => {
    const { run, given } = fakeRun(4000);
    const lint = (command) => ({ runner: "lint", argv: [command], failureCodes: [1], timeoutMs: 10_000 });

    const runs = await runPlans([plan("x", "a"), plan("y", "b"), lint("ruff"), lint("eslint")], "/", run);

    assert.deepEqual(given, [10_000, 10_000, 10_000, 10_000]);
    assert.ok(runs.every((r) => r.sharedRuns === undefined));
  });

  // Every place a timed-out run is kept and told again (a unit's record, a ledger's full run) keeps how its limit was shared.
  test("a kept record of a run past the shared limit still says the limit was shared, or that the run never started", async () => {
    const { failingOf, failingText } = await import("../../shared-node/unit-end.mjs");
    const { failingRuns } = await import("../../shared-node/test-run.mjs");
    const shared = { runner: "x", argv: [], exitCode: null, timedOut: true, limitSeconds: 10, sharedRuns: 3, durationMs: 2000, excerpt: "" };
    const unstarted = { ...shared, notStarted: true, durationMs: 0 };

    for (const kept of [failingOf({ runs: [shared, unstarted] }), failingRuns([shared, unstarted])]) {
      const text = failingText(kept);
      assert.match(text, /shared by the 3 runs of its runner in this pass/);
      assert.match(text, /pb did not start it/);
    }
  });

  // A run again in the pass (a failing check's rerun, a test's own file when its run alone cannot be read) once got the
  // runner's whole limit, so one pass could still run twice its timeout_seconds.
  test("a run again in the pass gets what the runs before it left of its runner's limit", async () => {
    const { run, given } = fakeRun(4000);
    const pass = passBudget([plan("x", "a")], "/", run);

    await pass.first(plan("x", "a"));
    const again = await pass.again(plan("x", "a"));

    assert.deepEqual(given, [10_000, 6000]);
    assert.equal(again.sharedRuns, 2);
    assert.equal(again.limitSeconds, 10);
  });

  test("a run again with nothing left of its runner's limit is not started, and reads as timed out", async () => {
    const { run, given } = fakeRun(12_000);
    const pass = passBudget([plan("x", "a")], "/", run);

    await pass.first(plan("x", "a"));
    const again = await pass.again(plan("x", "a"));

    assert.deepEqual(given, [10_000]);
    assert.deepEqual(again, { runner: "x", argv: ["run", "a"], exitCode: null, signal: null, timedOut: true, notStarted: true, limitSeconds: 10, sharedRuns: 2, durationMs: 0, excerpt: "", excerptTruncated: false });
  });

  test("a lint command run again keeps a limit of its own", async () => {
    const { run, given } = fakeRun(4000);
    const lint = { runner: "lint", argv: ["ruff"], failureCodes: [1], timeoutMs: 10_000 };
    const pass = passBudget([lint], "/", run);

    await pass.first(lint);
    await pass.again(lint);

    assert.deepEqual(given, [10_000, 10_000]);
  });

  // pb test --full, a build step's check of the tests outside its own: a failing check runs once more before pb believes it.
  test("a failing check's rerun gets what its pass left of the runner's limit", async () => {
    const given = [];
    const run = async (p) => {
      given.push(p.timeoutMs);
      return { runner: p.runner, argv: p.argv, exitCode: given.length === 1 ? 1 : 0, timedOut: false, durationMs: 4000, excerpt: "", failures: given.length === 1 ? ["✖ a"] : [] };
    };

    const runs = await settledRuns([plan("x", "a")], "/", run);

    assert.deepEqual(given, [10_000, 6000]);
    assert.deepEqual(runs[0].flaky, ["✖ a"]);
  });

  // The wiring: a real second run is stopped at what the first left of the shared limit.
  test("a real pass of two runs stops the second at the limit the two share", async () => {
    const sleeper = { runner: "x", argv: [process.execPath, "-e", "setTimeout(()=>{},400)"], failureCodes: [1], timeoutMs: 600 };

    const runs = await runPlans([sleeper, sleeper], process.cwd());

    assert.equal(runs[1].timedOut, true, "the second run cannot fit in what the first left");
    assert.equal(runs[1].limitSeconds, 0.6);
    assert.equal(runs[1].sharedRuns, 2);
  });
});
