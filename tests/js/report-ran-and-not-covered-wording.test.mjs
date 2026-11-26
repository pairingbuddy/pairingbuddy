// Task 114: the R20 gaps in what ran and what was not covered are closed.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildReport } from "../../shared-node/stage-run.mjs";

const STAGE = { name: "code-tdd", status: "active", runId: "wf_1", attempt: 1, startedAt: null };

const dirs = [];
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

const stepRecord = (exitCode, excerpt) => ({ stage: "code-tdd", attempt: 1, done: true, passed: true, timedOut: false, excerpt, head: "abc1234", sha: null, exitCodes: [exitCode] });

test("tdd-report-has-green-evidence", () => {
  const dir = mkdtempSync(join(tmpdir(), "pb-report-"));
  dirs.push(dir);
  const perTest = {
    t1: { red: stepRecord(1, "1 failing: t1 not implemented"), green: stepRecord(0, "1 passing: t1") },
  };
  const ledger = { stage: STAGE, stages: [], tests: { perTest }, checkpoints: [] };

  const { redEvidence, greenEvidence } = buildReport(ledger, dir, { rows: [] });

  assert.equal(redEvidence.length, 1, JSON.stringify(redEvidence));
  assert.ok(Array.isArray(greenEvidence), "the report has a greenEvidence list next to redEvidence");
  assert.deepEqual(greenEvidence.map(({ test_id, exitCodes }) => ({ test_id, exitCodes })), [{ test_id: "t1", exitCodes: [0] }]);
  assert.match(greenEvidence[0].excerpt, /1 passing: t1/, JSON.stringify(greenEvidence[0]));
});

test("uncovered-lens-is-a-sentence", () => {
  assert.fail("not implemented: an uncovered lens appears as a sentence in notCovered, not as a bare lens name");
});

test("refuter-not-checked-names-finding", () => {
  assert.fail("not implemented: a refuter's not_checked line in the report names the finding it concerns");
});

test("no-suite-note-when-stage-never-runs-tests", () => {
  assert.fail("not implemented: a stage that never runs the full suite does not carry the 'full suite did not run' note, and a stage that does run it still can");
});
