// Task 49: what the code-tdd report makes of the coverage loop. Each round of verify-test-coverage returns the gaps it
// still sees, so only the newest round of the attempt speaks for the stage, and a coverage check is no lens round.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildReport, closeStage } from "../../shared-node/stage-run.mjs";

const STAGE = { name: "code-tdd", status: "active", runId: "wf_1", attempt: 2, startedAt: null };
const LEDGER = { stage: STAGE, stages: [], tests: {}, checkpoints: [] };
const coverageKey = (round, attempt = 2) => `code-tdd.verify-test-coverage.-.r${round}.a${attempt}`;
const gap = (id) => ({ scenario_id: "s1", test_case_id: id, description: `no test for ${id}` });

const dirs = [];
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function artifactsWith(returns) {
  const dir = mkdtempSync(join(tmpdir(), "pb-report-"));
  dirs.push(dir);
  for (const [key, fields] of Object.entries(returns)) writeFileSync(join(dir, `${key}.json`), JSON.stringify({ pb_key: key, ambiguity: "", ...fields }));
  return dir;
}

test("the report's gaps are the newest coverage round's, not every round's", () => {
  const dir = artifactsWith({ [coverageKey(1)]: { gaps: [gap("c1"), gap("c2")] }, [coverageKey(2)]: { gaps: [gap("c2")] } });

  assert.deepEqual(buildReport(LEDGER, dir).gaps, [gap("c2")]);
});

test("a later round that closed every gap leaves the report with none", () => {
  const dir = artifactsWith({ [coverageKey(1)]: { gaps: [gap("c1")] }, [coverageKey(2)]: { gaps: [] } });

  assert.deepEqual(buildReport(LEDGER, dir).gaps, []);
});

test("a coverage check is no lens round, so the report still says none ran", () => {
  const dir = artifactsWith({ [coverageKey(1)]: { gaps: [] } });

  assert.ok(buildReport(LEDGER, dir).notCovered.some((line) => /no lens round/.test(line)));
});

test("a coverage return from an earlier attempt is not this attempt's", () => {
  const dir = artifactsWith({ [coverageKey(5, 1)]: { gaps: [gap("c1")] }, [coverageKey(1)]: { gaps: [] } });

  assert.deepEqual(buildReport(LEDGER, dir).gaps, []);
});

test("closing a stage keeps the startedAt it began with on its stages[] entry", () => {
  const startedAt = "2026-11-03T07:10:29.429Z";
  const ledger = { ...LEDGER, stage: { ...STAGE, startedAt }, spend: { agents: 0, tokens: 0 } };

  const closed = closeStage(ledger, "done", 1);

  assert.equal(closed.stages.find(({ name }) => name === STAGE.name).startedAt, startedAt);
});

// Task 82: the light-review lens return is not a lens round in the stage report.
test("report-light-review-return-is-no-lens-round", () => {
  const key = "code-tdd.lens.t1.r1.a2";
  const finding = { focus: "code-smell", rule: "r", severity: "medium", kind: "fix-here", claim: "a code-smell claim", where: "shared-node/a.mjs:1" };
  const dir = artifactsWith({ [key]: { focus_changes: [], findings: [finding] } });

  const lensMap = { rows: [{ stage: "tdd", lenses: [{ name: "some-lens" }], refute: "none" }] };

  const report = buildReport(LEDGER, dir, lensMap);

  assert.ok(report.notCovered.some((line) => /no lens round/.test(line)), "the light review is no lens round, so the report still says none ran");
  for (const list of ["survivors", "uncovered", "unrefuted"]) {
    assert.ok(!JSON.stringify(report[list]).includes(finding.claim), `the light-review finding is not in ${list}`);
  }
});

// Sixth watched run: what a reviewer could not read or check is a gap in the review, not a question for the human.
test("what a lens or a refuter could not check goes to the report's notCovered, by the review it limits", () => {
  const dir = artifactsWith({
    "code-tdd.lens.code.r1.a2": { not_checked: "I did not read the full cart.py.", findings: [] },
    "code-tdd.refuter.code-1.r1.a2": { not_checked: "The plan file was not there.", finding_id: "code-1", verdict: "survives" },
    "code-tdd.lens.tests.r1.a2": { not_checked: null, findings: [] },
  });

  const { notCovered } = buildReport(LEDGER, dir);

  assert.ok(notCovered.includes("the code review could not check: I did not read the full cart.py."), JSON.stringify(notCovered));
  assert.ok(notCovered.includes("the refuter of finding code-1 could not check: The plan file was not there."), JSON.stringify(notCovered));
  assert.equal(notCovered.filter((line) => line.includes("could not check")).length, 2, "a null not_checked adds nothing");
});

// ---------- a review of a step the stage left out on purpose ----------

const INTAKE = { name: "intake", status: "active", runId: "wf_1", attempt: 1, startedAt: null };
const intakeLedger = (task, plan = { path: "", title: "" }) => ({ stage: INTAKE, stages: [], tests: {}, checkpoints: [], taskType: "new_feature", task, plan });

test("intake on a stated type reports no uncovered review: the stated type is why none ran", () => {
  for (const plan of [{ path: "", title: "" }, { path: "docs/plans/p.md", title: "Plan" }]) {
    const report = buildReport(intakeLedger("Type: new_feature\n\nAdd the annex.", plan), artifactsWith({}));

    assert.deepEqual(report.uncovered, []);
    assert.deepEqual(report.skipped.map(({ step }) => step), ["artifact:classify-task"]);
    assert.match(report.skipped[0].reason, /states its type, new_feature/);
    assert.ok(!report.notCovered.some((line) => /returned nothing readable/.test(line)));
  }
});

test("intake with no stated type and no classification review reports it uncovered", () => {
  const report = buildReport(intakeLedger("Add the annex."), artifactsWith({ "intake.classify-task.-.r1.a1": { task_type: "new_feature", confidence: "certain" } }));

  assert.deepEqual(report.uncovered, ["classification"]);
  assert.deepEqual(report.skipped, []);
});
