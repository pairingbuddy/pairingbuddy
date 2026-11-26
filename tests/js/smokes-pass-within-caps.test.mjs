// Task 114: after the fixes, the re-run of smoke S9 passes within its cost and time cap. These are live runs, so each
// placeholder stands for a recorded run, not a deterministic assertion.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT } from "../smoke/claude-run.mjs";
import { S9_BUDGET_USD } from "../smoke/s9.mjs";

// The live run is by hand and costs money, so the test reads the record the run leaves in the committed recordings:
// the JSON line S9 prints, { passed, costUsd, phases: { finish, forcedStop } }. It fails until the post-fix re-run is
// recorded, and after that it fails when S9 did not pass, went over its cap, or either phase is missing.
const RESULT_PATH = join(REPO_ROOT, "tests", "smoke", "recordings", "t114-s9", "result.json");

test("s9-reruns-green-within-cap", () => {
  assert.ok(existsSync(RESULT_PATH), `no record of the S9 re-run at ${RESULT_PATH}`);
  const result = JSON.parse(readFileSync(RESULT_PATH, "utf8"));

  assert.equal(result.passed, true, `S9 finished green: ${result.cause}`);
  assert.equal(typeof result.costUsd, "number", "S9 records its cost");
  assert.ok(result.costUsd <= S9_BUDGET_USD, `S9 cost $${result.costUsd}, over its $${S9_BUDGET_USD} cap`);
  assert.ok(result.phases?.finish?.count >= 2, "the finishing phase published both units as draft PRs");
  assert.ok(result.phases?.forcedStop, "the forced stop phase ran and stopped");
});

test("s9-rerun-keeps-stage-reports", () => {
  assert.fail("not implemented: the S9 re-run capture keeps its stage reports and refuter artifacts in the committed folder so R20 claims can be checked");
});
