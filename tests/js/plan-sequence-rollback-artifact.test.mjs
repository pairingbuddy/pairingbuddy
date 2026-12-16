// Scenario: plan-sequence-rollback-restores-plan. pb rollback --artifact restores the saved plan MD when a plan-sequence fix is rejected.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { ATTEMPT, makeRepo, pb } from "./cli-repo-fixture.mjs";
import { buildKey, fixAttemptRound } from "../../shared-node/keys.mjs";

const STAGE = "plan-sequence";
const PLAN_PATH = "docs/plan.md";
const CONFIG_PATH = ".pairingbuddy/plan/plan-config.json";
const keyOf = (role) => buildKey({ stage: STAGE, role, item: "g1", round: fixAttemptRound(1), attempt: ATTEMPT });

// A plan-sequence repo with the plan MD written, a fix and a course-checker artifact in place, and the plan saved before the fix.
function arrangeSavedPlan(planBytes) {
  const repo = makeRepo({ ledger: { stage: { name: STAGE, status: "active", runId: "wf_1", attempt: ATTEMPT, startedAt: null } } });
  mkdirSync(join(repo.dir, "docs"), { recursive: true });
  writeFileSync(join(repo.dir, ".git", "info", "exclude"), `${PLAN_PATH}\n`, { flag: "a" });
  writeFileSync(join(repo.dir, PLAN_PATH), planBytes);
  mkdirSync(join(repo.dir, ".pairingbuddy", "plan"), { recursive: true });
  writeFileSync(join(repo.dir, CONFIG_PATH), JSON.stringify({ output_path: PLAN_PATH }));
  const fixKey = keyOf("fix");
  const checkerKey = keyOf("course-checker");
  const artifacts = join(repo.dir, ".pairingbuddy", "run", "task", "artifacts");
  writeFileSync(join(artifacts, `${fixKey}.json`), JSON.stringify({ pb_key: fixKey, ambiguity: "", commit_subject: "", files_changed: [] }));
  writeFileSync(join(artifacts, `${checkerKey}.json`), JSON.stringify({ pb_key: checkerKey, finding_id: "ordering-1", verdict: "wrong-direction", mistake: "missed-finding", what_went_wrong: "the fix moved the wrong task" }));
  const saved = pb(repo, "plan", "save", "--config", CONFIG_PATH);
  assert.equal(saved.code, 0, `plan save exits 0: stdout ${saved.stdout}, stderr ${saved.stderr}`);
  return { repo, fixKey, artifacts };
}

test("rollback-artifact-restores-plan-md-byte-for-byte", () => {
  const originalBytes = Buffer.from("# Plan  \r\n\r\n- [ ] Task 1: café — naïve 日本語\r\n\t\n   \n", "utf8");
  const { repo, fixKey, artifacts } = arrangeSavedPlan(originalBytes);
  writeFileSync(join(repo.dir, PLAN_PATH), "# Plan\n\n- [ ] Task 2: the fix's rewrite\n");

  const result = pb(repo, "rollback", "--artifact", "--from", fixKey);

  assert.equal(result.code, 0, `rollback exits 0: stdout ${result.stdout}, stderr ${result.stderr}`);
  assert.deepEqual(readFileSync(join(repo.dir, PLAN_PATH)), originalBytes, "the plan file holds the exact bytes it had before the fix attempt");
  assert.equal(existsSync(join(artifacts, `${fixKey}.json`)), false, "the fix artifact is set aside");
});

test("rollback-restores-plan-after-bad-verdict-in-stage", () => {
  assert.fail("not implemented: a course-checker verdict of wrong-direction ends with a rollback --artifact call, the plan file is restored to its pre-fix bytes, and the retry fix starts from those bytes");
});

test("rollback-second-fix-restores-latest-kept-plan", () => {
  assert.fail("not implemented: when fix 1 is kept and fix 2 is rejected, the rollback restores the plan as fix 1 left it, not the original plan");
});

test("rollback-other-stage-artifact-leaves-no-plan-touched", () => {
  assert.fail("not implemented: a pr-draft or other non-plan artifact rollback only moves the artifact aside and reads or writes no plan file");
});

test("rollback-artifact-missing-saved-plan-refused", () => {
  assert.fail("not implemented: a plan-sequence rollback --artifact with no saved plan copy refuses and leaves the plan file and the artifact where they were");
});
