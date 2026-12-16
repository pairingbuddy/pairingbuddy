// Scenario: plan-sequence-rollback-restores-plan. pb rollback --artifact restores the saved plan MD when a plan-sequence fix is rejected.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { runScript } from "./harness.mjs";

import { ATTEMPT, makeRepo, pb } from "./cli-repo-fixture.mjs";
import { buildKey, fixAttemptRound } from "../../shared-node/keys.mjs";

const STAGE = "plan-sequence";
const PLAN_PATH = "docs/plan.md";
const CONFIG_PATH = ".pairingbuddy/plan/plan-config.json";
const keyOf = (role, stage = STAGE) => buildKey({ stage, role, item: "g1", round: fixAttemptRound(1), attempt: ATTEMPT });

// A plan-sequence repo with the plan MD written, a fix and a course-checker artifact in place, and the plan saved before the fix.
function arrangeSavedPlan(planBytes, stage = STAGE, { save = true, checker = true, planPath = PLAN_PATH } = {}) {
  const repo = makeRepo({ ledger: { stage: { name: stage, status: "active", runId: "wf_1", attempt: ATTEMPT, startedAt: null } } });
  mkdirSync(dirname(join(repo.dir, planPath)), { recursive: true });
  writeFileSync(join(repo.dir, ".git", "info", "exclude"), `${planPath}\n`, { flag: "a" });
  writeFileSync(join(repo.dir, planPath), planBytes);
  mkdirSync(join(repo.dir, ".pairingbuddy", "plan"), { recursive: true });
  writeFileSync(join(repo.dir, CONFIG_PATH), JSON.stringify({ output_path: planPath }));
  const fixKey = keyOf("fix", stage);
  const checkerKey = keyOf("course-checker", stage);
  const artifacts = join(repo.dir, ".pairingbuddy", "run", "task", "artifacts");
  writeFileSync(join(artifacts, `${fixKey}.json`), JSON.stringify({ pb_key: fixKey, ambiguity: "", commit_subject: "", files_changed: [] }));
  if (checker) writeFileSync(join(artifacts, `${checkerKey}.json`), JSON.stringify({ pb_key: checkerKey, finding_id: "ordering-1", verdict: "wrong-direction", mistake: "missed-finding", what_went_wrong: "the fix moved the wrong task" }));
  if (save) {
    const saved = pb(repo, "plan", "save", "--config", CONFIG_PATH);
    assert.equal(saved.code, 0, `plan save exits 0: stdout ${saved.stdout}, stderr ${saved.stderr}`);
  }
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

test("rollback-restores-plan-after-bad-verdict-in-stage", async () => {
  const STAGE_FILE = fileURLToPath(new URL("../../workflows/plan-sequence.js", import.meta.url));
  const args = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "plan a feature" } };
  const sequenceKey = "plan-sequence.sequence-tasks.-.r1.a1";
  const firstFixKey = buildKey({ stage: STAGE, role: "fix", item: "g1", round: fixAttemptRound(1), attempt: 1 });
  const retryFixKey = buildKey({ stage: STAGE, role: "fix", item: "g1", round: fixAttemptRound(2), attempt: 1 });
  const parsed = { ok: true, plan: PLAN_PATH, units: [] };
  const parseAnswer = { cli_exit_code: 0, cli_output: JSON.stringify(parsed), pb_ran: 1, pb_docs: [parsed] };
  const finding = { rule: "a rule", severity: "high", kind: "fix-here", claim: "task 3 depends on task 5", where: "task 3" };
  const keyOf = (prompt) => /^Return pb_key exactly as: (.+)$/m.exec(prompt)[1];
  const verdicts = ["wrong-direction", "better"];
  const agent = async (prompt, { agentType }) => {
    if (agentType === "pairingbuddy:lens") {
      const lens = JSON.parse(/<lens>\n(.*)\n<\/lens>/.exec(prompt)[1]);
      return { pb_key: keyOf(prompt), ambiguity: null, findings: lens === "ordering" ? [finding] : [] };
    }
    if (agentType === "pairingbuddy:refuter") {
      return { pb_key: keyOf(prompt), finding_id: "ordering-1", verdict: "survives", reason: "the order breaks the dependency", ambiguity: null, not_checked: null };
    }
    if (agentType === "pairingbuddy:course-checker") {
      const findings = JSON.parse(/<findings>\n([\s\S]*?)\n<\/findings>/.exec(prompt)[1]);
      return { pb_key: keyOf(prompt), finding_id: findings[0].id, verdict: verdicts.shift(), mistake: "none", what_went_wrong: "the fix moved the wrong task" };
    }
    if (agentType === "pairingbuddy:runner") return prompt.includes("plan check") ? parseAnswer : { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true }) };
    return {};
  };
  const isRunner = ({ opts }) => opts.agentType === "pairingbuddy:runner";

  const { calls } = await runScript(STAGE_FILE, { args, agent });

  const indexOfCall = (predicate) => calls.findIndex(predicate);
  const saves = calls.filter((call) => isRunner(call) && call.prompt.includes("plan save"));
  const rollbackIndex = indexOfCall((call) => isRunner(call) && call.prompt.includes(`rollback --artifact --from ${firstFixKey}`));
  const fixIndexOf = (key) => indexOfCall(({ opts, prompt }) => opts.agentType === "pairingbuddy:sequence-tasks" && prompt.includes(`Return pb_key exactly as: ${key}`));
  const firstFixIndex = fixIndexOf(firstFixKey);
  const retryFixIndex = fixIndexOf(retryFixKey);
  const checkerIndex = indexOfCall(({ opts }) => opts.agentType === "pairingbuddy:course-checker");
  assert.notEqual(firstFixIndex, -1, "the first fix is started");
  assert.notEqual(retryFixIndex, -1, "a retry fix is started after the bad verdict");
  assert.ok(rollbackIndex > checkerIndex && checkerIndex > firstFixIndex, "the rollback --artifact call runs after the checker rejects the first fix");
  assert.equal(saves.length, 2, "the plan is saved before the first fix and again before the retry");
  assert.ok(calls.indexOf(saves[0]) < firstFixIndex, "the first save runs before the first fix");
  assert.ok(calls.indexOf(saves[1]) > rollbackIndex && calls.indexOf(saves[1]) < retryFixIndex, "the second save runs after the rollback restored the plan, before the retry fix starts from it");
  const retryPaths = JSON.parse(/<paths>\n(.+)\n<\/paths>/.exec(calls[retryFixIndex].prompt)[1]);
  assert.equal(retryPaths.sequence_result, `.pairingbuddy/run/task/artifacts/${sequenceKey}.json`, "the retry fix starts from the plan result of before the rejected fix");
});

test("rollback-second-fix-restores-latest-kept-plan", () => {
  const originalBytes = Buffer.from("# Plan\n\n- [ ] Task 1: the original\n", "utf8");
  const keptByFirstFix = Buffer.from("# Plan\r\n\r\n- [ ] Task 1: kept after fix 1 — café  \r\n", "utf8");
  const { repo, artifacts } = arrangeSavedPlan(originalBytes);
  writeFileSync(join(repo.dir, PLAN_PATH), keptByFirstFix);
  const resaved = pb(repo, "plan", "save", "--config", CONFIG_PATH);
  assert.equal(resaved.code, 0, `the second plan save exits 0: stdout ${resaved.stdout}, stderr ${resaved.stderr}`);
  const secondFixKey = buildKey({ stage: STAGE, role: "fix", item: "g1", round: fixAttemptRound(2), attempt: ATTEMPT });
  writeFileSync(join(artifacts, `${secondFixKey}.json`), JSON.stringify({ pb_key: secondFixKey, ambiguity: "", commit_subject: "", files_changed: [] }));
  const secondCheckerKey = buildKey({ stage: STAGE, role: "course-checker", item: "g1", round: fixAttemptRound(2), attempt: ATTEMPT });
  writeFileSync(join(artifacts, `${secondCheckerKey}.json`), JSON.stringify({ pb_key: secondCheckerKey, finding_id: "ordering-1", verdict: "wrong-direction", mistake: "missed-finding", what_went_wrong: "the second fix broke the order" }));
  writeFileSync(join(repo.dir, PLAN_PATH), "# Plan\n\n- [ ] Task 9: the second fix's rewrite\n");

  const result = pb(repo, "rollback", "--artifact", "--from", secondFixKey);

  assert.equal(result.code, 0, `rollback exits 0: stdout ${result.stdout}, stderr ${result.stderr}`);
  assert.deepEqual(readFileSync(join(repo.dir, PLAN_PATH)), keptByFirstFix, "the plan holds the bytes fix 1 left, not the original plan");
  assert.equal(existsSync(join(artifacts, `${secondFixKey}.json`)), false, "the second fix artifact is set aside");
});

test("rollback-other-stage-artifact-leaves-no-plan-touched", () => {
  const otherStage = "scenarios";
  const savedBytes = Buffer.from("# Plan\n\n- [ ] Task 1: the saved copy\n", "utf8");
  const currentBytes = Buffer.from("# Plan\n\n- [ ] Task 2: the plan as it stands now\n", "utf8");
  const { repo, fixKey: otherFixKey, artifacts } = arrangeSavedPlan(savedBytes, otherStage);
  writeFileSync(join(repo.dir, PLAN_PATH), currentBytes);

  const result = pb(repo, "rollback", "--artifact", "--from", otherFixKey);

  assert.equal(result.code, 0, `rollback exits 0: stdout ${result.stdout}, stderr ${result.stderr}`);
  assert.equal(existsSync(join(artifacts, `${otherFixKey}.json`)), false, "the other stage's artifact is set aside");
  assert.deepEqual(readFileSync(join(repo.dir, PLAN_PATH)), currentBytes, "the plan file is left as it stood, not restored from the saved copy");
});

test("rollback-artifact-missing-saved-plan-refused", () => {
  const planBytes = Buffer.from("# Plan\n\n- [ ] Task 2: the fix's rewrite, never saved before\n", "utf8");
  const { repo, fixKey, artifacts } = arrangeSavedPlan(planBytes, STAGE, { save: false });

  const result = pb(repo, "rollback", "--artifact", "--from", fixKey);

  assert.notEqual(result.code, 0, `rollback refuses with a nonzero exit: stdout ${result.stdout}, stderr ${result.stderr}`);
  assert.match(`${result.stdout}${result.stderr}`, /no saved plan copy/, "the refusal says there is no saved plan copy");
  assert.deepEqual(readFileSync(join(repo.dir, PLAN_PATH)), planBytes, "the plan file is left as it stood");
  assert.equal(existsSync(join(artifacts, `${fixKey}.json`)), true, "the fix artifact is not set aside");
});

// A fix that broke the parse spawns no course checker, so the rollback has no verdict to read: only --unjudged restores the plan.
test("rollback-artifact-unjudged-restores-plan-with-no-checker-verdict", () => {
  const originalBytes = Buffer.from("# Plan\n\n- [ ] Task 1: café — the plan before the broken fix\r\n", "utf8");
  const { repo, fixKey, artifacts } = arrangeSavedPlan(originalBytes, STAGE, { checker: false });
  writeFileSync(join(repo.dir, PLAN_PATH), "# Plan\n\n- [ ] this line no longer parses\n");

  const result = pb(repo, "rollback", "--artifact", "--unjudged", "--from", fixKey);

  assert.equal(result.code, 0, `rollback exits 0: stdout ${result.stdout}, stderr ${result.stderr}`);
  assert.deepEqual(readFileSync(join(repo.dir, PLAN_PATH)), originalBytes, "the plan file holds the exact bytes it had before the broken fix");
  assert.equal(existsSync(join(artifacts, `${fixKey}.json`)), false, "the fix artifact is set aside");
});

test("rollback-artifact-without-unjudged-refuses-with-no-checker-verdict", () => {
  const brokenBytes = Buffer.from("# Plan\n\n- [ ] this line no longer parses\n", "utf8");
  const { repo, fixKey } = arrangeSavedPlan(brokenBytes, STAGE, { checker: false });

  const result = pb(repo, "rollback", "--artifact", "--from", fixKey);

  assert.notEqual(result.code, 0, `rollback refuses with a nonzero exit: stdout ${result.stdout}, stderr ${result.stderr}`);
  assert.match(`${result.stdout}${result.stderr}`, /no course checker verdict/, "the refusal says there is no course checker verdict");
});

test("rollback-artifact-unjudged-counts-toward-the-cap-in-pb", () => {
  const MAX_ATTEMPTS = JSON.parse(readFileSync(fileURLToPath(new URL("../../contracts/lenses.json", import.meta.url)), "utf8")).maxAttempts;
  const { repo, artifacts } = arrangeSavedPlan(Buffer.from("# Plan\n\n- [ ] Task 1\n"), STAGE, { checker: false });
  const attempts = Array.from({ length: MAX_ATTEMPTS }, (_, i) => i + 1);

  const printed = attempts.map((n) => {
    const fixKey = buildKey({ stage: STAGE, role: "fix", item: "g1", round: fixAttemptRound(n), attempt: ATTEMPT });
    writeFileSync(join(artifacts, `${fixKey}.json`), JSON.stringify({ pb_key: fixKey, ambiguity: "", commit_subject: "", files_changed: [] }));
    const result = pb(repo, "rollback", "--artifact", "--unjudged", "--from", fixKey);
    assert.equal(result.code, 0, `rollback ${n} exits 0: stdout ${result.stdout}, stderr ${result.stderr}`);
    return JSON.parse(result.stdout);
  });

  assert.deepEqual(printed.map(({ failedAttempts }) => failedAttempts), attempts, "each unjudged rollback adds one failed attempt");
  assert.deepEqual(printed.map(({ capped }) => capped), attempts.map((n) => n === MAX_ATTEMPTS), "pb caps the stage at the rollback that reaches maxAttempts, and not before");
});

test("rollback-restores-plan-at-non-default-output-path", () => {
  const customPath = "planning/out/my-plan.md";
  const originalBytes = Buffer.from("# Plan  \r\n\r\n- [ ] Task 1: café — the saved plan\r\n", "utf8");
  const { repo, fixKey, artifacts } = arrangeSavedPlan(originalBytes, STAGE, { planPath: customPath });
  writeFileSync(join(repo.dir, customPath), "# Plan\n\n- [ ] Task 2: the fix's rewrite\n");
  const decoy = "# Decoy\n\n- [ ] Task 9: not the plan\n";
  mkdirSync(join(repo.dir, "docs"), { recursive: true });
  writeFileSync(join(repo.dir, PLAN_PATH), decoy);

  const result = pb(repo, "rollback", "--artifact", "--from", fixKey);

  assert.equal(result.code, 0, `rollback exits 0: stdout ${result.stdout}, stderr ${result.stderr}`);
  assert.deepEqual(readFileSync(join(repo.dir, customPath)), originalBytes, "the plan at output_path holds the exact bytes it had before the fix attempt");
  assert.equal(readFileSync(join(repo.dir, PLAN_PATH), "utf8"), decoy, "the decoy at docs/plan.md is left as it was");
  assert.equal(existsSync(join(artifacts, `${fixKey}.json`)), false, "the fix artifact is set aside");
});
