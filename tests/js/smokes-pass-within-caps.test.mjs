// Task 114: after the fixes, smokes S1 to S6 and S9 pass within their cost and time caps. These are live runs, so each
// placeholder stands for a recorded run, not a deterministic assertion.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BUDGET_USD, REPO_ROOT } from "../smoke/claude-run.mjs";
import { S6_BUDGET_USD } from "../smoke/s6.mjs";

// The live runs are by hand and cost money, so the test reads the record the run leaves in the committed recordings:
// one entry per smoke, { passed, costUsd }. It fails until the post-fix runs are recorded, and after that it fails
// when any smoke did not pass or went over its spend cap.
const RESULTS_PATH = join(REPO_ROOT, "tests", "smoke", "recordings", "t114-s1-to-s6", "results.json");
const CAPS_USD = { s1: BUDGET_USD, s2: BUDGET_USD, s3: BUDGET_USD, s4: BUDGET_USD, s5: BUDGET_USD, s6: S6_BUDGET_USD };

test("s1-to-s6-pass-within-caps", () => {
  assert.ok(existsSync(RESULTS_PATH), `no record of the S1 to S6 runs at ${RESULTS_PATH}`);
  const results = JSON.parse(readFileSync(RESULTS_PATH, "utf8"));

  for (const [smoke, capUsd] of Object.entries(CAPS_USD)) {
    const result = results[smoke];
    assert.ok(result, `${smoke} has no recorded run`);
    assert.equal(result.passed, true, `${smoke} finished green`);
    assert.equal(typeof result.costUsd, "number", `${smoke} records its cost`);
    assert.ok(result.costUsd <= capUsd, `${smoke} cost $${result.costUsd}, over its $${capUsd} cap`);
  }
});

test("s9-reruns-green-within-cap", () => {
  assert.fail("not implemented: the re-run of S9 passes both phases within the $6 cap, with both units published and the forced phase stopped");
});

test("s9-rerun-keeps-stage-reports", () => {
  assert.fail("not implemented: the S9 re-run capture keeps its stage reports and refuter artifacts in the committed folder so R20 claims can be checked");
});
