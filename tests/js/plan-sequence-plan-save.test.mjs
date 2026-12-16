// Scenario: plan-sequence-plan-md-saved-before-fix. The CLI saves the plan MD before each fix attempt so a bad fix can be undone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { makeRepo, pb } from "./cli-repo-fixture.mjs";
import { runScript } from "./harness.mjs";
import { buildKey, fixAttemptRound } from "../../shared-node/keys.mjs";

const STAGE = fileURLToPath(new URL("../../workflows/plan-sequence.js", import.meta.url));
const ARGS = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "plan a feature" } };
const GOOD_REPORT = { ok: true, plan: "docs/plan.md", units: [] };
const PARSED = { cli_exit_code: 0, cli_output: JSON.stringify(GOOD_REPORT), pb_ran: 1, pb_docs: [GOOD_REPORT] };
const OTHER_OK = { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true }) };
const FINDING = { rule: "a rule", severity: "medium", kind: "fix-here", claim: "task 3 depends on task 5", where: "task 3" };

const keyOf = (prompt) => /^Return pb_key exactly as: (.+)$/m.exec(prompt)?.[1] ?? "k";
const block = (prompt, tag) => JSON.parse(new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`).exec(prompt)[1]);
// Only the ordering lens finds anything; every refuter lets it stand; the course checker gives the verdicts in order.
const attackedWith = (verdicts) => async (prompt, { agentType }) => {
  if (agentType === "pairingbuddy:lens") {
    const lens = JSON.parse(/<lens>\n(.*)\n<\/lens>/.exec(prompt)[1]);
    return { pb_key: keyOf(prompt), ambiguity: null, findings: lens === "ordering" ? [FINDING] : [] };
  }
  if (agentType === "pairingbuddy:refuter") return { pb_key: keyOf(prompt), finding_id: "ordering-1", verdict: "survives", reason: "it stands", ambiguity: null, not_checked: null };
  if (agentType === "pairingbuddy:course-checker") return { pb_key: keyOf(prompt), finding_id: block(prompt, "findings")[0].id, verdict: verdicts.shift(), mistake: "none", what_went_wrong: "the fix moved the wrong task" };
  if (agentType === "pairingbuddy:runner") return prompt.includes("plan check") ? PARSED : OTHER_OK;
  return {};
};
const isSave = ({ opts, prompt }) => opts.agentType === "pairingbuddy:runner" && prompt.includes("plan save");
const isRollback = ({ opts, prompt }) => opts.agentType === "pairingbuddy:runner" && prompt.includes(" rollback ");
const isFixCall = (key) => ({ opts, prompt }) => opts.agentType === "pairingbuddy:sequence-tasks" && prompt.includes(`Return pb_key exactly as: ${key}`);
const fixKeyOf = (attempt) => buildKey({ stage: "plan-sequence", role: "fix", item: "g1", round: fixAttemptRound(attempt), attempt: 1 });

test("plan-sequence-saves-plan-before-each-fix", async () => {
  const { calls } = await runScript(STAGE, { args: ARGS, agent: attackedWith(["wrong-direction", "better"]) });

  const fixes = [1, 2].map((attempt) => calls.find(isFixCall(fixKeyOf(attempt))));
  assert.ok(fixes.every((fix) => fix !== undefined), "the first fix and the retry after the rollback both run");
  const saves = calls.filter(isSave);
  assert.equal(saves.length, 2, "the plan MD is saved once per fix attempt");
  const rollback = calls.find(isRollback);
  assert.ok(rollback !== undefined, "the bad verdict rolls the plan back");
  const [firstSave, retrySave] = saves.map((save) => calls.indexOf(save));
  const [firstFix, retryFix] = fixes.map((fix) => calls.indexOf(fix));
  const rollbackAt = calls.indexOf(rollback);
  assert.ok(firstSave < firstFix, "the first save runs before the first fix");
  assert.ok(retrySave < retryFix, "the retry's save runs before the retry fix");
  assert.ok(retrySave > rollbackAt, "the retry's save runs after the rollback that restored the plan");
});

test("plan-save-copies-plan-md-byte-for-byte", () => {
  const repo = makeRepo();
  const planPath = "docs/plan.md";
  const planBytes = Buffer.from("# Plan  \r\n\r\n- [ ] Task 1: caf\u00e9 \u2014 na\u00efve \u65e5\u672c\u8a9e\r\n\t\n   \n", "utf8");
  mkdirSync(join(repo.dir, "docs"), { recursive: true });
  writeFileSync(join(repo.dir, planPath), planBytes);
  mkdirSync(join(repo.dir, ".pairingbuddy", "plan"), { recursive: true });
  writeFileSync(join(repo.dir, ".pairingbuddy", "plan", "plan-config.json"), JSON.stringify({ output_path: planPath }));

  const result = pb(repo, "plan", "save", "--config", ".pairingbuddy/plan/plan-config.json");

  assert.equal(result.code, 0, `plan save exits 0: stdout ${result.stdout}, stderr ${result.stderr}`);
  const { saved } = JSON.parse(result.stdout);
  assert.deepEqual(readFileSync(join(repo.dir, saved)), planBytes, "the saved copy holds the plan's exact bytes");
  assert.deepEqual(readFileSync(join(repo.dir, planPath)), planBytes, "the plan itself is left as it was");
});

test("plan-save-refuses-missing-plan", () => {
  const repo = makeRepo();
  const planPath = "docs/plan.md";
  const configDir = join(repo.dir, ".pairingbuddy", "plan");
  mkdirSync(configDir, { recursive: true });
  writeFileSync(join(configDir, "plan-config.json"), JSON.stringify({ output_path: planPath }));

  const result = pb(repo, "plan", "save", "--config", ".pairingbuddy/plan/plan-config.json");

  assert.equal(result.code, 1, `plan save refuses: stdout ${result.stdout}, stderr ${result.stderr}`);
  assert.ok(result.stderr.includes(planPath), `the refusal names the missing plan: ${result.stderr}`);
  assert.ok(!result.stderr.includes("unexpected failure"), `the refusal is a clear message, not a crash: ${result.stderr}`);
  assert.deepEqual(readdirSync(configDir), ["plan-config.json"], "no copy is written beside the config");
});

test("plan-save-copies-non-default-output-path", () => {
  const repo = makeRepo();
  const planPath = "planning/out/my-plan.md";
  const planBytes = Buffer.from("# My plan\r\n\r\n- [ ] Task 1: café — naïve\r\n\t\n", "utf8");
  mkdirSync(join(repo.dir, "planning", "out"), { recursive: true });
  writeFileSync(join(repo.dir, planPath), planBytes);
  mkdirSync(join(repo.dir, "docs"), { recursive: true });
  writeFileSync(join(repo.dir, "docs", "plan.md"), "# decoy plan\n");
  mkdirSync(join(repo.dir, ".pairingbuddy", "plan"), { recursive: true });
  writeFileSync(join(repo.dir, ".pairingbuddy", "plan", "plan-config.json"), JSON.stringify({ output_path: planPath }));

  const result = pb(repo, "plan", "save", "--config", ".pairingbuddy/plan/plan-config.json");

  assert.equal(result.code, 0, `plan save exits 0: stdout ${result.stdout}, stderr ${result.stderr}`);
  const report = JSON.parse(result.stdout);
  assert.equal(report.plan, planPath, "the report names the non-default plan path");
  assert.deepEqual(readFileSync(join(repo.dir, report.saved)), planBytes, "the saved copy holds the exact bytes of the plan at output_path, not the decoy");
  assert.deepEqual(readFileSync(join(repo.dir, planPath)), planBytes, "the plan itself is left as it was");
});

test("plan-save-refuses-missing-file-at-non-default-output-path", () => {
  const repo = makeRepo();
  const planPath = "planning/out/my-plan.md";
  const configDir = join(repo.dir, ".pairingbuddy", "plan");
  mkdirSync(join(repo.dir, "docs"), { recursive: true });
  writeFileSync(join(repo.dir, "docs", "plan.md"), "# decoy plan\n");
  mkdirSync(configDir, { recursive: true });
  writeFileSync(join(configDir, "plan-config.json"), JSON.stringify({ output_path: planPath }));

  const result = pb(repo, "plan", "save", "--config", ".pairingbuddy/plan/plan-config.json");

  assert.equal(result.code, 1, `plan save refuses despite the decoy at docs/plan.md: stdout ${result.stdout}, stderr ${result.stderr}`);
  assert.ok(result.stderr.includes(planPath), `the refusal names the missing non-default plan: ${result.stderr}`);
  assert.ok(!result.stderr.includes("unexpected failure"), `the refusal is a clear message, not a crash: ${result.stderr}`);
  assert.deepEqual(readdirSync(configDir), ["plan-config.json"], "no copy is written beside the config");
});
