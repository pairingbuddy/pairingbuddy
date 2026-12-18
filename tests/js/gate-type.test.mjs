import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { buildKey } from "../../shared-node/keys.mjs";
import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { openDoubts } from "../../shared-node/gates.mjs";
import { loadStages } from "../../shared-node/stages.mjs";
import { RUNNER_WITHOUT_SELECTOR, makeRepo, pb, pbWithEnv } from "./cli-repo-fixture.mjs";
import { INTAKE_DONE } from "./ledger-fixture.mjs";
import { pbJson } from "./pb-json.mjs";

// Placeholders for Task 92. Each one becomes a real test before its code is written.

const G_TYPE = "G:type";

// A run whose intake is done at attempt 1 and whose G:type has no record yet, with the intake classify-task return filed.
// testConfig, when given, replaces the repo's test-config.json and the ledger's configHash follows it.
function repoAtTypeGate({ confidence, ambiguity = "", taskType = "config_change", returnedType = taskType, task, plan, mode = "auto", stageAttempt = 1, returnAttempt = 1, testConfig, stop, extraReturns = [] }) {
  const repo = makeRepo();
  const taskDir = join(repo.dir, ".pairingbuddy", "run", "task");
  const ledgerPath = join(taskDir, "ledger.json");
  const { gates: { [G_TYPE]: _passed, ...gates }, ...ledger } = readLedger(ledgerPath);
  const configHash = testConfig === undefined ? ledger.configHash : createHash("sha256").update(testConfig).digest("hex");
  if (testConfig !== undefined) writeFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"), testConfig);
  writeLedger(ledgerPath, {
    ...ledger,
    configHash,
    ...(stop === undefined ? {} : { stop }),
    ...(task === undefined ? {} : { task }),
    ...(plan === undefined ? {} : { plan }),
    taskType,
    policy: { mode, source: "permission_mode" },
    stage: { name: "intake", status: "done", runId: "wf_1", attempt: stageAttempt, startedAt: null },
    stages: [INTAKE_DONE],
    gates,
  });
  for (const { role, item = null, round, attempt = returnAttempt, ...body } of extraReturns) {
    const key = buildKey({ stage: "intake", role, item, round, attempt });
    writeFileSync(join(taskDir, "artifacts", `${key}.json`), JSON.stringify({ pb_key: key, ambiguity: "", task_type: taskType, rationale: "test", ...body }));
  }
  if (confidence === undefined) return repo;
  const pbKey = buildKey({ stage: "intake", role: "classify-task", item: null, round: 1, attempt: returnAttempt });
  writeFileSync(join(taskDir, "artifacts", `${pbKey}.json`), JSON.stringify({ pb_key: pbKey, ambiguity, task_type: returnedType, confidence, rationale: "test" }));
  return repo;
}

test("gate-type-passes-when-certain-under-auto", () => {
  const repo = repoAtTypeGate({ confidence: "certain" });

  const result = pb(repo, "gate", "eval");

  assert.equal(result.code, 0, `pb gate eval exits 0, stderr ${result.stderr}`);
  assert.deepEqual(pbJson(result.stdout), { ok: true, result: "auto-pass", gate: G_TYPE, source: "auto" }, "a certain classification passes G:type under auto");
});
function evalNeedsHuman(repo) {
  const result = pb(repo, "gate", "eval");
  assert.equal(result.code, 0, `pb gate eval exits 0, stderr ${result.stderr}`);
  return pbJson(result.stdout);
}

test("gate-type-asks-when-unsure", () => {
  const repo = repoAtTypeGate({ confidence: "unsure" });

  const out = evalNeedsHuman(repo);

  assert.equal(out.result, "needs-human", "an unsure classification asks at G:type");
  assert.match(out.reason, /classifier does not report certain/, "the reason names the classifier");
});

// Live S9 run: Solo (no human) stopped at G:type on an unsure type, and nobody could ever answer. With no human, pb takes
// the classifier's type, and the record keeps that it was unsure and that no human was there.
for (const [label, noHuman] of [["solo", { PAIRINGBUDDY_SOLO: "true" }], ["claude -p", { CLAUDE_CODE_ENTRYPOINT: "sdk-cli" }]]) {
  test(`gate-type-passes-an-unsure-type-with-a-question-when-no-human-answers: ${label}`, () => {
    const repo = repoAtTypeGate({ confidence: "unsure", ambiguity: "Should the helper change too?" });

    const result = pbWithEnv(repo, noHuman, "gate", "eval");

    assert.equal(result.code, 0, `pb gate eval exits 0, stderr ${result.stderr}`);
    assert.equal(pbJson(result.stdout).result, "auto-pass", "no human answers, so the classifier's type stands");
    const ledger = readLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"));
    assert.deepEqual(ledger.gates[G_TYPE], { source: "auto", confidence: "unsure", noHuman: true }, "the record says it passed unsure with no human");
  });
}

test("gate-type-still-asks-an-unsure-type-under-a-non-auto-policy-when-a-human-is-there", () => {
  const repo = repoAtTypeGate({ confidence: "unsure", mode: "default" });

  const out = evalNeedsHuman(repo);

  assert.equal(out.result, "needs-human");
});

test("gate-type-passes-when-likely-with-no-doubt-under-auto", () => {
  const repo = repoAtTypeGate({ confidence: "likely" });

  const result = pb(repo, "gate", "eval");

  assert.equal(result.code, 0, `pb gate eval exits 0, stderr ${result.stderr}`);
  assert.deepEqual(pbJson(result.stdout), { ok: true, result: "auto-pass", gate: G_TYPE, source: "auto" }, "a likely classification with no open question passes G:type under auto");
});

test("gate-type-records-a-pass-on-likely-so-the-report-can-say-so", () => {
  const repo = repoAtTypeGate({ confidence: "likely" });

  pb(repo, "gate", "eval");

  const ledger = readLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"));
  assert.deepEqual(ledger.gates[G_TYPE], { source: "auto", confidence: "likely" }, "the gate record keeps the confidence it passed on");
});

test("gate-type-asks-a-likely-type-under-a-non-auto-policy", () => {
  const repo = repoAtTypeGate({ confidence: "likely", mode: "default" });

  const out = evalNeedsHuman(repo);

  assert.match(out.reason, /classifier does not report certain/, "outside auto, a likely type still asks, as before");
});

test("gate-type-asks-a-likely-type-with-a-question-even-with-a-unit-open-under-auto", () => {
  const repo = repoAtTypeGate({ confidence: "likely", ambiguity: "Is this a config change or a new feature?" });
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "T1a", tasks: [], commits: [] }));

  const out = evalNeedsHuman(repo);

  assert.equal(out.result, "needs-human", "with no type stated in the task, a question on the type is asked now");
});

test("gate-type-asks-a-certain-type-with-a-question-even-with-a-unit-open-under-auto", () => {
  const repo = repoAtTypeGate({ confidence: "certain", ambiguity: "Is this a config change or a new feature?" });
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "T1a", tasks: [], commits: [] }));

  const out = evalNeedsHuman(repo);

  assert.equal(out.result, "needs-human", "a question on the type is asked now, whatever the confidence");
});

test("gate-type-asks-an-unsure-type-with-a-question-even-with-a-unit-open-under-auto", () => {
  const repo = repoAtTypeGate({ confidence: "unsure", ambiguity: "Is this a config change or a new feature?" });
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "T1a", tasks: [], commits: [] }));

  const out = evalNeedsHuman(repo);

  assert.equal(out.result, "needs-human", "with no type the classifier stands behind, the run cannot pick a workflow, so it asks");
});

test("gate-type-asks-without-classification-return", () => {
  const repo = repoAtTypeGate({});

  const out = evalNeedsHuman(repo);

  assert.equal(out.result, "needs-human", "no classify-task return asks at G:type");
});

test("gate-type-ignores-voided-return", () => {
  const repo = repoAtTypeGate({ confidence: "certain", stageAttempt: 2, returnAttempt: 1 });

  const out = evalNeedsHuman(repo);

  assert.equal(out.result, "needs-human", "an attempt-1 return does not count once intake is at attempt 2");
});

test("gate-type-asks-under-non-auto-policy-even-when-certain", () => {
  const repo = repoAtTypeGate({ confidence: "certain", mode: "default" });

  const out = evalNeedsHuman(repo);

  assert.equal(out.result, "needs-human", "a non-auto policy asks at G:type");
  assert.match(out.reason, /the gate policy is default, not auto/, "the reason is the policy");
});

test("gate-type-asks-when-runner-lacks-selector-template", () => {
  const repo = repoAtTypeGate({ confidence: "certain", taskType: "bug_fix" });

  const out = evalNeedsHuman(repo);

  assert.equal(out.result, "needs-human", "a runner without selector_template asks at G:type");
  assert.ok(out.reason.includes(RUNNER_WITHOUT_SELECTOR), "the reason names the runner");
  assert.match(out.reason, /selector_template/, "the reason names selector_template");
  assert.ok(out.reason.startsWith(`runner ${RUNNER_WITHOUT_SELECTOR} has no selector_template`), "one runner is named in the singular");
  assert.doesNotMatch(out.reason, /abandon/, "no run is abandoned: the changed file is asked about, then the run goes on");
});

test("gate-type-passes-when-every-runner-has-a-selector-template", () => {
  const testConfig = JSON.stringify({ source_directory: ".", runners: { fake: { name: "fake", command: "node fake.mjs", test_directory: "tests", file_pattern: "*.mjs", run_args: [], selector_template: ["{test_file}::{test_function}"] } }, default_runner: "fake" });
  const repo = repoAtTypeGate({ confidence: "certain", taskType: "bug_fix", testConfig });

  const result = pb(repo, "gate", "eval");

  assert.equal(result.code, 0, `pb gate eval exits 0, stderr ${result.stderr}`);
  assert.deepEqual(pbJson(result.stdout), { ok: true, result: "auto-pass", gate: G_TYPE, source: "auto" }, "a certain bug_fix whose runners all select one test passes G:type");
});

test("gate-type-names-the-missing-selector-before-the-classifier", () => {
  const repo = repoAtTypeGate({ confidence: "likely", taskType: "bug_fix" });

  const out = evalNeedsHuman(repo);

  assert.match(out.reason, /selector_template/, "the selector problem is the reason given");
});

test("gate-type-gives-a-stop-before-its-own-reason", () => {
  const repo = repoAtTypeGate({ confidence: "likely", stop: { reason: "agent-budget", seq: 0, code: "agent-budget" } });

  const out = evalNeedsHuman(repo);

  assert.match(out.reason, /^the run stopped: agent-budget/, "the stop is the reason, not the classifier");
});

test("certain-kept-fix-after-likely-first-passes", () => {
  const repo = repoAtTypeGate({ confidence: "likely", extraReturns: [{ role: "fix", item: "g1", round: 2, confidence: "certain" }] });

  const result = pb(repo, "gate", "eval");

  assert.equal(result.code, 0, `pb gate eval exits 0, stderr ${result.stderr}`);
  assert.deepEqual(pbJson(result.stdout), { ok: true, result: "auto-pass", gate: G_TYPE, source: "auto" }, "the kept fix's certain classification, not the likely first one, decides G:type");
});
test("unsure-kept-fix-after-certain-first-asks", () => {
  const repo = repoAtTypeGate({ confidence: "certain", extraReturns: [{ role: "fix", item: "g1", round: 2, confidence: "unsure" }] });

  const out = evalNeedsHuman(repo);

  assert.equal(out.result, "needs-human", "the kept fix's unsure classification, not the certain first one, decides G:type");
  assert.match(out.reason, /classifier does not report certain/, "the reason names the classifier");
});

test("open-survivor-without-kept-fix-asks-under-auto", () => {
  const repo = repoAtTypeGate({ confidence: "certain" });
  const survivor = { id: "f1", lens: "classification", class: "fix", blocking: true, rule: "type-fits-task", message: "the task reads as a bug fix, not a config change" };
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "report.json"), JSON.stringify({ stage: "intake", attempt: 1, survivors: [survivor], refuted: [], unrefuted: [], uncovered: [], gaps: [] }));

  const out = evalNeedsHuman(repo);

  assert.equal(out.result, "needs-human", "an open classification finding asks at G:type under auto");
  assert.match(out.reason, /classification lens has an open finding/, "the reason names the classification lens");
});
test("survivor-with-kept-fix-passes", () => {
  const repo = repoAtTypeGate({ confidence: "certain", extraReturns: [{ role: "fix", item: "g1", round: 2, confidence: "certain" }] });
  const survivor = { id: "f1", lens: "classification", class: "fix", blocking: true, rule: "type-fits-task", message: "the task reads as a bug fix, not a config change" };
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "report.json"), JSON.stringify({ stage: "intake", attempt: 1, survivors: [survivor], refuted: [], unrefuted: [], uncovered: [], gaps: [] }));

  const result = pb(repo, "gate", "eval");

  assert.equal(result.code, 0, `pb gate eval exits 0, stderr ${result.stderr}`);
  assert.deepEqual(pbJson(result.stdout), { ok: true, result: "auto-pass", gate: G_TYPE, source: "auto" }, "a kept fix return stands in for the open classification finding, so G:type passes under auto");
});
test("non-blocking-survivor-passes", () => {
  const repo = repoAtTypeGate({ confidence: "certain" });
  const survivor = { id: "f1", lens: "classification", class: "fix", blocking: false, message: "the task text could also read as a refactoring" };
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "report.json"), JSON.stringify({ stage: "intake", attempt: 1, survivors: [survivor], refuted: [], unrefuted: [], uncovered: [], gaps: [] }));

  const result = pb(repo, "gate", "eval");

  assert.equal(result.code, 0, `pb gate eval exits 0, stderr ${result.stderr}`);
  assert.deepEqual(pbJson(result.stdout), { ok: true, result: "auto-pass", gate: G_TYPE, source: "auto" }, "a non-blocking survivor is not an open finding, so G:type passes under auto");
});

const BLOCKING_SURVIVOR = { id: "f1", lens: "classification", class: "fix", blocking: true, rule: "type-fits-task", message: "the task reads as a bug fix, not a config change" };
const writeReport = (repo, attempt = 1) => writeFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "report.json"), JSON.stringify({ stage: "intake", attempt, survivors: [BLOCKING_SURVIVOR], refuted: [], unrefuted: [], uncovered: [], gaps: [] }));

test("voided-fix-does-not-stand-in-for-open-survivor", () => {
  const repo = repoAtTypeGate({ confidence: "certain", stageAttempt: 2, returnAttempt: 2, extraReturns: [{ role: "fix", item: "g1", round: 2, attempt: 1, confidence: "certain" }] });
  writeReport(repo, 2);

  const out = evalNeedsHuman(repo);

  assert.equal(out.result, "needs-human", "an attempt-1 fix does not count as kept once intake is at attempt 2");
  assert.match(out.reason, /classification lens has an open finding/, "the reason names the classification lens");
});
test("gate-type-names-the-missing-selector-before-the-lens", () => {
  const repo = repoAtTypeGate({ confidence: "certain", taskType: "bug_fix" });
  writeReport(repo);

  const out = evalNeedsHuman(repo);

  assert.match(out.reason, /selector_template/, "the selector problem is the reason given");
});
test("gate-type-names-the-classifier-before-the-lens", () => {
  const repo = repoAtTypeGate({ confidence: "unsure" });
  writeReport(repo);

  const out = evalNeedsHuman(repo);

  assert.match(out.reason, /classifier does not report certain/, "the classifier's doubt is the reason given");
});
test("another-stage-fix-return-does-not-decide-g-type", () => {
  const repo = repoAtTypeGate({ confidence: "certain" });
  const key = buildKey({ stage: "code-scenarios", role: "fix", item: "g1", round: 3, attempt: 1 });
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "artifacts", `${key}.json`), JSON.stringify({ pb_key: key, confidence: "likely" }));

  const result = pb(repo, "gate", "eval");

  assert.equal(result.code, 0, `pb gate eval exits 0, stderr ${result.stderr}`);
  assert.deepEqual(pbJson(result.stdout), { ok: true, result: "auto-pass", gate: G_TYPE, source: "auto" }, "only intake's own returns decide G:type");
});

// ---------- a doubt the fix answered ----------

const CLASSIFICATION_FINDING = { rule: "confidence-fits-evidence", severity: "medium", kind: "fix-here", claim: "rating 'certain' is overconfident", where: "classification" };
const lensReturn = (ambiguity = "The task text is short.") => ({ role: "lens", item: "classification", round: 1, ambiguity, findings: [CLASSIFICATION_FINDING] });
const fixReturn = (ambiguity = "Likely, not certain?") => ({ role: "fix", item: "g1", round: 2, confidence: "certain", ambiguity });
const checkerReturn = (verdict = "better") => ({ role: "course-checker", item: "g1", round: 2, finding_id: "classification-1", verdict, mistake: "none", what_went_wrong: "" });

test("a lens doubt and a fix doubt pass once the check kept the fix", () => {
  const repo = repoAtTypeGate({ confidence: "likely", extraReturns: [lensReturn(), fixReturn(), checkerReturn()] });

  const result = pb(repo, "gate", "eval");

  assert.equal(result.code, 0, `pb gate eval exits 0, stderr ${result.stderr}`);
  assert.deepEqual(pbJson(result.stdout), { ok: true, result: "auto-pass", gate: G_TYPE, source: "auto" }, "the kept fix answered the lens's finding, so neither doubt stands");
});

const LENS_FILE = "intake.lens.classification.r1.a1.json";
const FIX_FILE = "intake.fix.g1.r2.a1.json";

test("a fix the check did not keep keeps its doubt and the lens's", () => {
  const repo = repoAtTypeGate({ confidence: "certain", extraReturns: [lensReturn(), fixReturn(), checkerReturn("wrong-direction")] });

  const out = evalNeedsHuman(repo);

  assert.equal(out.reason, `these returns carry an open ambiguity: ${FIX_FILE}, ${LENS_FILE}`);
});

test("a fix the ledger rolled back keeps its doubt, even with a better check", () => {
  const repo = repoAtTypeGate({ confidence: "certain", extraReturns: [lensReturn(null), fixReturn(), checkerReturn()] });
  const ledgerPath = join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
  const ledger = readLedger(ledgerPath);
  writeLedger(ledgerPath, { ...ledger, fixes: { rollbacks: [{ key: FIX_FILE.replace(/\.json$/, ""), kind: "artifact", ref: null, sha: null, base: null }] } });

  const out = evalNeedsHuman(repo);

  assert.equal(out.reason, `the return ${FIX_FILE} carries an open ambiguity`);
});

// Live: classify-task returned spike with an open doubt, a kept fix made it bug_fix with none, and G:type still asked
// the superseded question. The gate judges the current version, the kept fix.
test("a kept fix that replaced the classification clears the original's doubt", () => {
  const repo = repoAtTypeGate({ confidence: "likely", ambiguity: "Spike or bug fix?", extraReturns: [fixReturn(""), checkerReturn()] });

  const result = pb(repo, "gate", "eval");

  assert.equal(result.code, 0, `pb gate eval exits 0, stderr ${result.stderr}`);
  assert.deepEqual(pbJson(result.stdout), { ok: true, result: "auto-pass", gate: G_TYPE, source: "auto" }, "the fix replaced the return that asked");
});

test("gate-type-passes-under-auto-when-the-task-states-its-type-and-the-classifier-is-unsure", () => {
  const repo = repoAtTypeGate({ confidence: "unsure", returnedType: "refactoring", task: "Task 4: Cache the build\n\nType: config_change. Only CI files change.\n" });

  const result = pb(repo, "gate", "eval");

  assert.equal(result.code, 0, `pb gate eval exits 0, stderr ${result.stderr}`);
  assert.deepEqual(pbJson(result.stdout), { ok: true, result: "auto-pass", gate: G_TYPE, source: "auto", stated: "config_change", statedBy: "plan" }, "the type the approved plan states is certain, whatever the classifier thought");
});

const STATED_TASK = "Task 4: Cache the build\n\nType: config_change. Only CI files change.\n";

test("gate-type-passes-a-stated-type-under-a-non-auto-policy", () => {
  const repo = repoAtTypeGate({ confidence: "certain", task: STATED_TASK, mode: "default" });

  const result = pb(repo, "gate", "eval");

  assert.equal(result.code, 0, `pb gate eval exits 0, stderr ${result.stderr}`);
  assert.equal(pbJson(result.stdout).result, "auto-pass", "the type the approved plan states needs no human, whatever the policy");
});

test("gate-type-passes-a-stated-type-with-no-question-on-a-classifier-doubt", () => {
  const repo = repoAtTypeGate({ confidence: "likely", returnedType: "refactoring", ambiguity: "Is this refactoring rather than a config change?", task: STATED_TASK });
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "T1a", tasks: [], commits: [] }));

  const out = evalNeedsHuman(repo);

  assert.deepEqual(out, { ok: true, result: "auto-pass", gate: G_TYPE, source: "auto", stated: "config_change", statedBy: "plan" }, "the stated type passes, and the classifier's doubt is asked nowhere, not even later");
});

test("gate-type-records-the-type-as-the-human's-when-the-human-stated-it", () => {
  const repo = repoAtTypeGate({ confidence: "unsure", returnedType: "refactoring", task: "Task 4: Cache the build\n\nType: new_feature (your answer at G:type)" });

  const out = pbJson(pb(repo, "gate", "eval").stdout);

  assert.equal(out.statedBy, "human");
  assert.deepEqual(readLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json")).gates[G_TYPE], { source: "auto", stated: "new_feature", statedBy: "human" });
});

test("gate-type-settles-the-classifier-doubt-once-a-stated-type-passes", () => {
  const repo = repoAtTypeGate({ confidence: "likely", returnedType: "refactoring", ambiguity: "Is this refactoring rather than a config change?", task: STATED_TASK });
  pb(repo, "gate", "eval");

  const ledger = readLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"));
  const doubts = openDoubts(loadStages(new URL("../..", import.meta.url).pathname), ledger, repo.dir);

  assert.deepEqual(doubts, [], "no later gate asks the classifier's doubt on a type the plan stated");
});

// ---------- a stated type ran no classification review ----------

// Live, 2026-12-17: single tasks run one after another with no plan, each starting "Type: new_feature". Intake ran no
// classifier and no lens on the stated type; the report pb wrote then (and a report a pb from before this fix left on a
// resumed run) named the classification review uncovered, and G:type asked "One review did not get done" on every task.
test("gate-type-passes-a-stated-type-whose-classification-review-never-ran-with-or-without-a-plan", () => {
  for (const [plan, by] of [[{ path: "", title: "" }, "task"], [{ path: "docs/plans/p.md", title: "Plan" }, "plan"]]) {
    const repo = repoAtTypeGate({ task: "Type: config_change\n\nMove the build cache.", plan });
    writeFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "report.json"), JSON.stringify({ stage: "intake", attempt: 1, survivors: [], refuted: [], unrefuted: [], uncovered: ["classification"], gaps: [] }));

    const out = evalNeedsHuman(repo);

    assert.deepEqual(out, { ok: true, result: "auto-pass", gate: G_TYPE, source: "auto", stated: "config_change", statedBy: by }, `no plan: ${plan.path === ""}`);
    assert.deepEqual(readLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json")).gates[G_TYPE], { source: "auto", stated: "config_change", statedBy: by }, "the stated type is the gate's evidence");
  }
});

test("gate-type-still-asks-when-the-classification-pb-made-itself-went-unreviewed", () => {
  const repo = repoAtTypeGate({ confidence: "certain", task: "Move the build cache." });
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "report.json"), JSON.stringify({ stage: "intake", attempt: 1, survivors: [], refuted: [], unrefuted: [], uncovered: ["classification"], gaps: [] }));

  const out = evalNeedsHuman(repo);

  assert.equal(out.result, "needs-human");
  assert.match(out.reason, /a lens is uncovered: classification/);
});
