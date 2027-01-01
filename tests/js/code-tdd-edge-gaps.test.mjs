// The build's end hands it behaviour no test covers: an acceptance check still failing, or behaviour a step after the
// build would have written with no failing test first (shared-node/edge-behaviour.mjs). pb's finish names them as a
// coverage report, and the build adds a test case for each through its placeholders step, then RED, then GREEN. Live, a
// document-template feature (2026-12-17): the safety net's fixers wrote the missing sections outside RED and GREEN.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { blockOf, keyInPrompt, runScript } from "./harness.mjs";

const STAGE = fileURLToPath(new URL("../../workflows/code-tdd.js", import.meta.url));
const PLUGIN_ROOT = "/plugins/pairingbuddy";
const PB = `node ${PLUGIN_ROOT}/cli/pb.mjs`;
const ARGS = { attempt: 1, pluginRoot: PLUGIN_ROOT, task: { description: "render the template" } };
const SCENARIOS_PATH = ".pairingbuddy/run/task/artifacts/code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1.json";
const PLACEHOLDERS = "pairingbuddy:create-test-placeholders";
const RUNNER = "pairingbuddy:runner";
const GAPS = ".pairingbuddy/run/edge-gaps.json";

const row = (id) => ({ test_id: id, test_case_id: id, scenario_id: "s", runner_id: "node", test_file: "tests/a.test.mjs", test_function: id });
const commandsOf = (prompt) => blockOf(prompt, "commands").split("\n").map((line) => line.replace(`${PB} `, ""));
const pbKeyOf = ({ prompt }) => keyInPrompt(prompt);
const stepsOf = (calls) => calls.map((call) => (call.opts.agentType === RUNNER ? commandsOf(call.prompt).join(" && ") : `${call.opts.agentType.replace("pairingbuddy:", "")} ${pbKeyOf(call)}`));

test("the build's finish that hands it edge gaps runs the placeholders step on them, then each new test's RED and GREEN, then finishes again", async () => {
  let finishes = 0;
  let placeholders = 0;
  const agent = async (prompt, opts) => {
    const pb_key = keyInPrompt(prompt);
    if (opts.agentType === RUNNER) {
      const [command] = commandsOf(prompt);
      if (command === "tdd state") return { pb_key, cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, scenarios: SCENARIOS_PATH, tests: null, red: [], green: [], covered: [] }) };
      if (command === "stage finish") {
        finishes += 1;
        return { pb_key, cli_exit_code: 0, cli_output: JSON.stringify(finishes === 1 ? { ok: true, finished: false, stage: "code-tdd", gaps: GAPS, handed: ["acceptance-1"] } : { ok: true, finished: true, stage: "code-tdd" }) };
      }
      return { pb_key, cli_exit_code: 0, cli_output: "{\"ok\":true}" };
    }
    if (opts.agentType === PLACEHOLDERS) placeholders += 1;
    return { pb_key, ambiguity: "", commit_subject: "x", files_changed: [], ...(opts.agentType === PLACEHOLDERS ? { tests: placeholders === 1 ? [row("t1")] : [row("t1"), row("t2")] } : {}) };
  };

  const { calls, result } = await runScript(STAGE, { args: ARGS, agent });

  const steps = stepsOf(calls);
  const second = calls.filter(({ opts }) => opts.agentType === PLACEHOLDERS)[1];
  assert.ok(second, steps.join("\n"));
  const paths = JSON.parse(blockOf(second.prompt, "paths"));
  assert.equal(paths.coverage_report, GAPS, "the placeholders step reads pb's gaps");
  assert.equal(paths.tests, ".pairingbuddy/run/task/tests-now.json", "and keeps the rows so far");
  const after = steps.slice(steps.indexOf(stepsOf([second])[0]));
  assert.deepEqual(after, [
    "create-test-placeholders code-tdd.create-test-placeholders.-.r2.a1",
    "checkpoint --step placeholders --from code-tdd.create-test-placeholders.-.r2.a1",
    "tdd state",
    "implement-tests code-tdd.implement-tests.t2.r1.a1",
    "checkpoint --step red --from code-tdd.implement-tests.t2.r1.a1",
    "implement-code code-tdd.implement-code.t2.r1.a1",
    "checkpoint --step green --from code-tdd.implement-code.t2.r1.a1",
    "stage finish",
  ], "only the new test cycles, and the stage finishes again");
  assert.equal(result.stopReason, null);
  assert.deepEqual(result.tests, ["t1", "t2"]);
});

// Live (T14 Rework 10, 2027-01-01): the safety net sent gaps back to the build, and its first placeholders step saw only
// the scenarios, all covered. pb tdd state hands the gaps the build owes, and the opening placeholders step reads them.
test("a build sent back with gaps runs its first placeholders step on them", async () => {
  const agent = async (prompt, opts) => {
    const pb_key = keyInPrompt(prompt);
    if (opts.agentType !== RUNNER) return { pb_key, ambiguity: "", commit_subject: "x", files_changed: [], ...(opts.agentType === PLACEHOLDERS ? { tests: [row("edge-1")] } : {}) };
    const [command] = commandsOf(prompt);
    if (command === "tdd state") return { pb_key, cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, coverageReport: GAPS, scenarios: SCENARIOS_PATH, tests: null, red: [], green: [], covered: [] }) };
    return { pb_key, cli_exit_code: 0, cli_output: JSON.stringify(command === "stage finish" ? { ok: true, finished: true, stage: "code-tdd" } : { ok: true }) };
  };

  const { calls } = await runScript(STAGE, { args: ARGS, agent });

  const first = calls.find(({ opts }) => opts.agentType === PLACEHOLDERS);
  assert.equal(JSON.parse(blockOf(first.prompt, "paths")).coverage_report, GAPS);
});
