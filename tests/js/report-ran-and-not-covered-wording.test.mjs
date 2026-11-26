// Task 114: the R20 gaps in what ran and what was not covered are closed.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
  const dir = mkdtempSync(join(tmpdir(), "pb-report-"));
  dirs.push(dir);
  const ledger = { stage: STAGE, stages: [], tests: {}, checkpoints: [] };
  const lensMap = { rows: [{ stage: "tdd", lenses: [{ name: "code" }], refute: "none", maxRefuters: 1, maxFindingsPerLens: 5 }] };

  const { notCovered } = buildReport(ledger, dir, lensMap);

  const line = notCovered.find((entry) => /\bcode\b/.test(typeof entry === "string" ? entry : JSON.stringify(entry)) && !/^the full suite|^no lens round/.test(String(entry)));
  assert.equal(typeof line, "string", `the uncovered lens is a string line, not an object: ${JSON.stringify(notCovered)}`);
  assert.ok(line.trim().split(/\s+/).length >= 4, `the line is a sentence, not a bare lens name: ${line}`);
});

test("refuter-not-checked-names-finding", () => {
  const dir = mkdtempSync(join(tmpdir(), "pb-report-"));
  dirs.push(dir);
  const key = "code-tdd.refuter.code-1.r1.a1";
  writeFileSync(join(dir, `${key}.json`), JSON.stringify({ pb_key: key, ambiguity: "", not_checked: "The plan file was not there.", finding_id: "code-1", verdict: "survives", reason: "the code does what the finding says" }));
  const ledger = { stage: STAGE, stages: [], tests: {}, checkpoints: [] };

  const { notCovered } = buildReport(ledger, dir, { rows: [] });

  const lines = notCovered.filter((line) => line.includes("The plan file was not there."));
  assert.equal(lines.length, 1, JSON.stringify(notCovered));
  assert.match(lines[0], /code-1/, `the not_checked line names the finding it concerns: ${lines[0]}`);
});

test("no-suite-note-when-stage-never-runs-tests", () => {
  const dir = mkdtempSync(join(tmpdir(), "pb-report-"));
  dirs.push(dir);
  const noTests = { stage: STAGE, stages: [], tests: {}, checkpoints: [] };
  const someTests = { stage: STAGE, stages: [], tests: { unit: { stage: "code-tdd", attempt: 1, done: true, passed: true, timedOut: false, excerpt: "ok", head: "abc1234", sha: null, exitCodes: [0] } }, checkpoints: [] };
  const suiteNote = (line) => /full suite/.test(line);

  const quiet = buildReport(noTests, dir, { rows: [] });
  const running = buildReport(someTests, dir, { rows: [] });

  assert.deepEqual(quiet.notCovered.filter(suiteNote), [], `a stage that never runs tests has no full-suite note: ${JSON.stringify(quiet.notCovered)}`);
  assert.equal(running.notCovered.filter(suiteNote).length, 1, `a stage that runs tests without the full suite still says so: ${JSON.stringify(running.notCovered)}`);
});
