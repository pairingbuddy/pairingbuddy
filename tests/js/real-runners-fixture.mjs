// This repo's real runners and one light test per runner, shared by real-runners-self-check (pytest and node, every step)
// and real-runners-mod (the mod runner, about 80 s, in the slow tier).
import assert from "node:assert/strict";
import { spawnSync } from "./pb-in-process.mjs";
import { fileURLToPath } from "node:url";

import { ownFilePlan, runPlan, testPlan } from "../../shared-node/test-run.mjs";

export const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");

// This repo's runners, as its .pairingbuddy/test-config.json names them, with in-repo commands.
export const CONFIG = {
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
export const ROWS = [
  { test_id: "py", runner_id: "pytest", test_file: "tests/scripts/test_build_workflows.py", test_function: "test_committed_code_config_matches_a_fresh_build" },
  { test_id: "js", runner_id: "node", test_file: "tests/js/plain-names.test.mjs", test_function: "the intake stage, its type gate and the classify-task agent have plain names" },
  { test_id: "mod", runner_id: "mod", test_file: "mod/no-repeat.test.tsx", test_function: "with-the-pane-closed-the-band-leads-with-the-task" },
];

export const hasClaude = () => spawnSync("claude", ["--version"], { encoding: "utf8" }).status === 0;

// One test alone and its own file, in pb's forms, each passing.
export async function runsInPbForms(row) {
  for (const plan of [testPlan(CONFIG, row), ownFilePlan(CONFIG, row, ROOT)]) {
    const run = await runPlan({ ...plan, timeoutMs: 540_000 }, ROOT);
    const said = `${plan.argv.join(" ")} exited ${run.exitCode}:\n${run.excerpt.slice(-1500)}`;
    assert.doesNotMatch(run.excerpt, /no test named/, `pb called ${plan.runner} in a form it does not take: ${said}`);
    assert.equal(run.timedOut, false, said);
    assert.equal(run.exitCode, 0, said);
  }
}
