import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { blockOf, runScript, keyInPrompt } from "./harness.mjs";
import { readLabel } from "../../shared-node/labels.mjs";

// Task 49: the coverage loop of the built code-tdd stage, for new_feature and bug_fix. After the cycles
// verify-test-coverage reports gaps, and each gap sends the stage back to placeholders and cycles for the new tests, up
// to a bound. Gaps left after it finish the stage as usual, and the gate asks about them. The agents are recording
// stand-ins, and a runner stand-in answers the way the runner relays the CLI.
const STAGE = fileURLToPath(new URL("../../workflows/code-tdd.js", import.meta.url));
const PLUGIN_ROOT = "/plugins/pairingbuddy";
const PB = `node ${PLUGIN_ROOT}/cli/pb.mjs`;
const ARGS = { attempt: 1, pluginRoot: PLUGIN_ROOT, task: { description: "add a discount" } };
const SCENARIOS_PATH = ".pairingbuddy/run/task/artifacts/code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1.json";
const MAX_LOOPS = 2;
const RUNNER = "pairingbuddy:runner";
const PLACEHOLDERS = "pairingbuddy:create-test-placeholders";
const TESTS = "pairingbuddy:implement-tests";
const CODE = "pairingbuddy:implement-code";
const LENS = "pairingbuddy:lens";
const COVERAGE = "pairingbuddy:verify-test-coverage";
const artifact = (key) => `.pairingbuddy/run/task/artifacts/${key}.json`;
const TESTS_VIEW = ".pairingbuddy/run/task/tests-now.json";

const row = (test_id) => ({ test_id, test_case_id: "c", scenario_id: "s", runner_id: "pytest", test_file: "tests/test_a.py", test_function: `test_${test_id}` });
const gap = { scenario_id: "s", test_case_id: "c2", description: "no test for a zero discount" };
const commandsOf = ({ prompt }) => blockOf(prompt, "commands").split("\n").map((line) => line.replace(`${PB} `, ""));
const isRunner = ({ opts }) => opts.agentType === RUNNER;
const pbKeyOf = ({ prompt }) => keyInPrompt(prompt);
const callsOf = (calls, agentType) => calls.filter(({ opts }) => opts.agentType === agentType);

const accepted = { cli_exit_code: 0, cli_output: "{\"ok\":true}" };
const stateOutput = (over) => JSON.stringify({ ok: true, scenarios: SCENARIOS_PATH, tests: null, red: [], green: [], covered: [], ...over });
const report = (gaps) => ({ ambiguity: "", status: gaps.length === 0 ? "complete" : "incomplete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 1, test_cases_total: 1 + gaps.length, gaps });

// Each placeholders call returns the next list of rows, and each coverage round the next list of gaps. The last stays.
function standIn({ rows = [[row("t1")]], gaps = [[]], state = {}, worker = () => undefined } = {}) {
  let placeholders = 0;
  let rounds = 0;
  return async (prompt, opts) => {
    const pb_key = keyInPrompt(prompt);
    if (opts.agentType === RUNNER) {
      const commands = commandsOf({ prompt });
      const [command] = commands;
      return { pb_key, ...(command === "tdd state" ? { cli_exit_code: 0, cli_output: stateOutput(state) } : accepted) };
    }
    const override = worker(opts.agentType, pb_key, prompt);
    if (override !== undefined) return override;
    if (opts.agentType === COVERAGE) return { pb_key, ...report(gaps[Math.min(rounds++, gaps.length - 1)]) };
    if (opts.agentType === PLACEHOLDERS) return { pb_key, ambiguity: "", commit_subject: "x", files_changed: [], tests: rows[Math.min(placeholders++, rows.length - 1)] };
    return { pb_key, ambiguity: "", commit_subject: "x", files_changed: opts.agentType === TESTS || opts.agentType === CODE ? ["tests/js/a.test.mjs"] : [] };
  };
}

const runStage = (options, args = ARGS) => runScript(STAGE, { args, agent: standIn(options) });

const stepsOf = (calls) => calls.map((call) => (isRunner(call) ? commandsOf(call).join(" && ") : `${call.opts.agentType.replace("pairingbuddy:", "")} ${pbKeyOf(call)}`));

test("code-tdd-checks-coverage-once-after-the-cycles-when-nothing-is-missing", async () => {
  const { calls, result } = await runStage();

  assert.deepEqual(stepsOf(calls).slice(-2), ["verify-test-coverage code-tdd.verify-test-coverage.-.r1.a1", "stage finish"]);
  assert.equal(callsOf(calls, COVERAGE).length, 1);
  assert.equal(result.stopReason, null);
});

// A gap a full-env test covers names the final check that ran it (full_env_test): the check is told which final checks
// the task has and how each last ended, so it can name one. With none, it gets no block.
test("code-tdd-the-coverage-check-gets-the-task's-final-checks-with-their-newest-results", async () => {
  const finalChecks = [{ id: "dev-db", result: "pass" }, { id: "smoke", result: "not run" }];
  const { calls } = await runStage({ state: { finalChecks } });

  assert.deepEqual(JSON.parse(blockOf(callsOf(calls, COVERAGE)[0].prompt, "final_checks")), finalChecks);
  const { calls: none } = await runStage();
  assert.doesNotMatch(callsOf(none, COVERAGE)[0].prompt, /<final_checks>/);
});

test("code-tdd-the-coverage-check-gets-its-paths-under-the-one-input-rule", async () => {
  const { calls } = await runStage();

  assert.deepEqual(JSON.parse(blockOf(callsOf(calls, COVERAGE)[0].prompt, "paths")), {
    scenarios: SCENARIOS_PATH,
    tests: TESTS_VIEW,
    test_config: ".pairingbuddy/test-config.json",
    human_guidance: ".pairingbuddy/human-guidance.json",
  });
});

test("code-tdd-a-gap-loops-back-to-placeholders-and-cycles-only-the-new-tests", async () => {
  const { calls, result } = await runStage({ rows: [[row("t1")], [row("t1"), row("t2")]], gaps: [[gap], []] });

  assert.deepEqual(stepsOf(calls).slice(7), [
    "verify-test-coverage code-tdd.verify-test-coverage.-.r1.a1",
    "create-test-placeholders code-tdd.create-test-placeholders.-.r2.a1",
    "checkpoint --step placeholders --from code-tdd.create-test-placeholders.-.r2.a1",
    "implement-tests code-tdd.implement-tests.t2.r1.a1",
    "checkpoint --step red --from code-tdd.implement-tests.t2.r1.a1",
    "implement-code code-tdd.implement-code.t2.r1.a1",
    "checkpoint --step green --from code-tdd.implement-code.t2.r1.a1",
    "verify-test-coverage code-tdd.verify-test-coverage.-.r2.a1",
    "stage finish",
  ]);
  assert.deepEqual(result.tests, ["t1", "t2"]);
  assert.equal(result.stopReason, null);
});

// Live: a case whose behaviour a full-env test (one that needs a dev database the single-test runs lack) already checks
// was sent back to the build, which can never run that test. A gap that names such a test is a record for pb's task end,
// which accepts it once the final check that ran the test passed: it is no work for the build's loop.
test("code-tdd-a-gap-covered-by-a-full-env-test-is-no-work-for-the-build", async () => {
  const fullEnv = { ...gap, full_env_test: { test_file: "tests/test_orders_db.py", test_function: "test_batches_stay_complete", final_check: "dev-db" } };
  const { calls, result } = await runStage({ rows: [[row("t1")], [row("t1"), row("t2")]], gaps: [[fullEnv], []] });

  assert.equal(callsOf(calls, PLACEHOLDERS).length, 1, "no new placeholders round for it");
  assert.deepEqual(stepsOf(calls).slice(-2), ["verify-test-coverage code-tdd.verify-test-coverage.-.r1.a1", "stage finish"]);
  assert.equal(result.stopReason, null);
});

// Live (pb 4be41d3e): a case the session took out of the task came back as a coverage gap, and the build wrote it. A cut
// test case is no work for the build: a row still planned for it never cycles, and a gap for it plants nothing.
test("code-tdd-a-test-case-that-was-cut-is-no-work-for-the-build", async () => {
  const held = { ...row("t2"), test_case_id: "orders-held" };
  const { calls, result } = await runStage({ rows: [[row("t1"), held]], gaps: [[{ ...gap, test_case_id: "orders-held" }]], state: { cut: ["orders-held"] } });

  assert.equal(callsOf(calls, PLACEHOLDERS).length, 1, "no new placeholders round for it");
  assert.equal(callsOf(calls, TESTS).length, 1, "only t1 cycles");
  assert.deepEqual(result.tests, ["t1"]);
});

// Live: an answer dropped decision-1, whose row named an older orders test already passing in the tree, and the build
// asked to take that test out. A cut drops only work pb still owes: the older test stays on the list.
test("code-tdd-a-cut-test-case-keeps-its-older-test-on-the-list", async () => {
  const older = { ...row("t2"), test_case_id: "decision-1", existing: true };
  const { result } = await runStage({ rows: [[row("t1"), older]], state: { cut: ["decision-1"] } });

  assert.deepEqual(result.tests, ["t1", "t2"]);
});

test("code-tdd-the-loop-gives-placeholders-the-gaps-and-the-rows-so-far, and the next check the new rows", async () => {
  const { calls } = await runStage({ rows: [[row("t1")], [row("t1"), row("t2")]], gaps: [[gap], []] });
  const [, again] = callsOf(calls, PLACEHOLDERS);

  assert.deepEqual(JSON.parse(blockOf(again.prompt, "paths")), {
    scenarios: SCENARIOS_PATH,
    test_config: ".pairingbuddy/test-config.json",
    human_guidance: ".pairingbuddy/human-guidance.json",
    tests: TESTS_VIEW,
    coverage_report: artifact("code-tdd.verify-test-coverage.-.r1.a1"),
  });
  // Every agent reads the list as pb resolves it now (pb writes it after each step), never an artifact as it was made.
  assert.equal(JSON.parse(blockOf(callsOf(calls, COVERAGE)[1].prompt, "paths")).tests, TESTS_VIEW);
  assert.equal(JSON.parse(blockOf(callsOf(calls, TESTS)[1].prompt, "paths")).tests, TESTS_VIEW);
});

test("code-tdd-the-loop-holds-its-bound-and-leaves-the-gaps-for-the-gate", async () => {
  const { calls, result } = await runStage({ rows: [[row("t1")], [row("t1"), row("t2")], [row("t1"), row("t2"), row("t3")]], gaps: [[gap]] });

  assert.equal(callsOf(calls, COVERAGE).length, MAX_LOOPS + 1);
  assert.equal(callsOf(calls, PLACEHOLDERS).length, MAX_LOOPS + 1, "the first placeholders, then one per loop");
  assert.deepEqual(stepsOf(calls).slice(-2), [`verify-test-coverage code-tdd.verify-test-coverage.-.r${MAX_LOOPS + 1}.a1`, "stage finish"]);
  assert.equal(result.stopReason, null, "gaps are no stop: the stage finishes, and the gate asks");
  assert.deepEqual(result.tests, ["t1", "t2", "t3"]);
});

test("code-tdd-a-loop-that-adds-no-test-still-holds-its-bound", async () => {
  const { calls, result } = await runStage({ gaps: [[gap]] });

  assert.equal(callsOf(calls, COVERAGE).length, MAX_LOOPS + 1);
  assert.equal(callsOf(calls, TESTS).length, 1, "only t1 ever cycles");
  assert.equal(result.stopReason, null);
});

test("code-tdd-loop-labels-and-keys-follow-the-contract", async () => {
  const { calls } = await runStage({ rows: [[row("t1")], [row("t1"), row("t2")]], gaps: [[gap], []] });

  assert.deepEqual(callsOf(calls, COVERAGE).map(({ opts }) => opts.label), ["pb1 code-tdd - verify-test-coverage - r1", "pb1 code-tdd - verify-test-coverage - r2"]);
  for (const { opts } of calls) assert.equal(readLabel(opts.label).unknown, false, opts.label);
  const keys = calls.map(pbKeyOf);
  assert.equal(new Set(keys).size, keys.length, keys.join("\n"));
});

test("code-tdd-the-coverage-schema-is-the-contract-with-the-key-in-the-prompt", async () => {
  const { calls } = await runStage();
  const contract = JSON.parse(readFileSync(new URL("../../contracts/schemas/verify-test-coverage-result.schema.json", import.meta.url), "utf8"));
  const [call] = callsOf(calls, COVERAGE);

  const { schema } = call.opts;
  assert.deepEqual(schema, contract);
});

test("code-tdd-a-coverage-check-that-returns-nothing-is-spawned-again-then-stops", async () => {
  let lost = 1;
  const once = await runStage({ worker: (agentType) => (agentType === COVERAGE && lost-- > 0 ? null : undefined) });
  assert.deepEqual(callsOf(once.calls, COVERAGE).map(pbKeyOf), ["code-tdd.verify-test-coverage.-.r1.a1", "code-tdd.verify-test-coverage.-.r2.a1"]);
  assert.equal(once.result.stopReason, null);

  const always = await runStage({ worker: (agentType) => (agentType === COVERAGE ? null : undefined) });
  assert.equal(callsOf(always.calls, COVERAGE).length, 3);
  assert.equal(always.result.stopReason, "step-failed");
  assert.equal(always.calls.some(({ prompt }) => prompt.includes("stage finish")), false);
});

// The safety net reviews the whole task once, at its end: no cycle of a new feature has a review of its own.
test("code-tdd-new-feature-reviews-no-cycle-on-its-own", async () => {
  const { calls } = await runStage({
    rows: [[row("t1")], [row("t1"), row("t2")]],
    gaps: [[gap], []],
  });

  assert.deepEqual(callsOf(calls, LENS), []);
  assert.deepEqual(calls.filter(({ opts }) => /refactor-(code|tests)$/.test(opts.agentType ?? "")), []);
});
