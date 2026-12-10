// pb's own calls against this repo's real runners: pytest, node --test and the mod runner (cli/mod-test-one.mjs over
// `claude plugin test`), in the forms pb hands them. Every fake runner in the other tests takes whatever it is given, so
// a form a real runner does not take shipped once and stopped pb's own build (2026-12-05). This test runs each runner for
// real, in the two forms a build step uses: one test alone (RED, GREEN, the recheck) and the test's own file (what pb
// trusts when a run of the test alone cannot be read).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { fullSuitePlans, ownFilePlan, runPlan, testPlan } from "../../shared-node/test-run.mjs";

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

// One light test per runner, by the name its file declares. Never tests/test_js_suite.py: its file runs the JS suite, this
// file included.
const ROWS = [
  { test_id: "py", runner_id: "pytest", test_file: "tests/test_task_tool_filter.py", test_function: "test_exits_for_non_task_tool" },
  { test_id: "js", runner_id: "node", test_file: "tests/js/plain-names.test.mjs", test_function: "the intake stage, its type gate and the classify-task agent have plain names" },
  { test_id: "mod", runner_id: "mod", test_file: "mod/no-repeat.test.tsx", test_function: "with-the-pane-closed-the-band-leads-with-the-task" },
];

const hasClaude = () => spawnSync("claude", ["--version"], { encoding: "utf8" }).status === 0;

test("each runner's forms come from its config: one test alone, its own file, and its whole run", () => {
  const alone = Object.fromEntries(ROWS.map((row) => [row.runner_id, testPlan(CONFIG, row).argv]));
  assert.deepEqual(alone.mod, ["node", "cli/mod-test-one.mjs", "mod/no-repeat.test.tsx", "with-the-pane-closed-the-band-leads-with-the-task"]);
  assert.deepEqual(alone.pytest.slice(-2), ["tests/test_task_tool_filter.py::test_exits_for_non_task_tool", "-q"]);
  const file = Object.fromEntries(ROWS.map((row) => [row.runner_id, ownFilePlan(CONFIG, row, ROOT).argv]));
  assert.deepEqual(file.mod, ["node", "cli/mod-test-one.mjs", "mod/no-repeat.test.tsx"], "the mod runner takes one file: never a file in its name slot");
  assert.equal(fullSuitePlans(CONFIG, ROOT).length, 3);
});

for (const row of ROWS) {
  test(`${row.runner_id}: one test alone and its own file run in pb's forms, and pass`, async (t) => {
    if (row.runner_id === "mod" && !hasClaude()) {
      t.diagnostic("claude is not on PATH: the mod runner is not checked here");
      return;
    }
    for (const plan of [testPlan(CONFIG, row), ownFilePlan(CONFIG, row, ROOT)]) {
      const run = await runPlan({ ...plan, timeoutMs: 540_000 }, ROOT);
      const said = `${plan.argv.join(" ")} exited ${run.exitCode}:\n${run.excerpt.slice(-1500)}`;
      assert.doesNotMatch(run.excerpt, /no test named/, `pb called ${plan.runner} in a form it does not take: ${said}`);
      assert.equal(run.timedOut, false, said);
      assert.equal(run.exitCode, 0, said);
    }
  });
}
