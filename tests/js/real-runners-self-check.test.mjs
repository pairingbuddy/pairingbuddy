// pb's own calls against this repo's real runners: pytest, node --test and the mod runner (cli/mod-test-one.mjs over
// `claude plugin test`), in the forms pb hands them. Every fake runner in the other tests takes whatever it is given, so
// a form a real runner does not take shipped once and stopped pb's own build (2026-12-05). This test runs each runner for
// real, in the two forms a build step uses: one test alone (RED, GREEN, the recheck) and the test's own file (what pb
// trusts when a run of the test alone cannot be read).
import { test } from "node:test";
import assert from "node:assert/strict";

import { fullSuitePlans, ownFilePlan, testPlan } from "../../shared-node/test-run.mjs";
import { CONFIG, ROOT, ROWS, runsInPbForms } from "./real-runners-fixture.mjs";

test("each runner's forms come from its config: one test alone, its own file, and its whole run", () => {
  const alone = Object.fromEntries(ROWS.map((row) => [row.runner_id, testPlan(CONFIG, row).argv]));
  assert.deepEqual(alone.mod, ["node", "cli/mod-test-one.mjs", "mod/no-repeat.test.tsx", "with-the-pane-closed-the-band-leads-with-the-task"]);
  assert.deepEqual(alone.pytest.slice(-2), ["tests/scripts/test_build_workflows.py::test_committed_code_config_matches_a_fresh_build", "-q"]);
  const file = Object.fromEntries(ROWS.map((row) => [row.runner_id, ownFilePlan(CONFIG, row, ROOT).argv]));
  assert.deepEqual(file.mod, ["node", "cli/mod-test-one.mjs", "mod/no-repeat.test.tsx"], "the mod runner takes one file: never a file in its name slot");
  assert.equal(fullSuitePlans(CONFIG, ROOT).length, 3);
});

// The mod runner's real run is in real-runners-mod.test.mjs, in the slow tier.
for (const row of ROWS.filter(({ runner_id: id }) => id !== "mod")) {
  test(`${row.runner_id}: one test alone and its own file run in pb's forms, and pass`, () => runsInPbForms(row));
}
