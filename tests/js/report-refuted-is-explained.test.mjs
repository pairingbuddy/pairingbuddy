// Task 114: a stage report says what was refuted and why, and says so when nothing was attacked.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildReport } from "../../shared-node/stage-run.mjs";

const STAGE = { name: "code-tdd", status: "active", runId: "wf_1", attempt: 1, startedAt: null };
const LEDGER = { stage: STAGE, stages: [], tests: {}, checkpoints: [] };
const REFUTING_MAP = { rows: [{ stage: "tdd", lenses: [{ name: "code" }], refute: "one", maxRefuters: 1, maxFindingsPerLens: 5 }] };
const FINDING = { focus: "code", rule: "r", severity: "high", kind: "fix-here", claim: "rounds the wrong way", where: "shared-node/a.mjs:1" };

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

test("refuted-entry-carries-reason", () => {
  const reason = "the helper rounds half up, so the claimed off-by-one cannot happen";
  const dir = artifactsWith({
    "code-tdd.lens.code.r1.a1": { findings: [FINDING] },
    "code-tdd.refuter.code-1.r1.a1": { finding_id: "code-1", verdict: "refuted", reason, not_checked: null },
  });

  const { refuted } = buildReport(LEDGER, dir, REFUTING_MAP);

  assert.equal(refuted.length, 1, JSON.stringify(refuted));
  assert.equal(refuted[0].reason, reason, JSON.stringify(refuted[0]));
});

test("refuter-schema-requires-reason", () => {
  assert.fail("not implemented: the refuter return schema has a reason field, and the contract tests for schemas and inline agent schemas agree");
});

test("no-refuter-stage-says-not-refuted", () => {
  assert.fail("not implemented: a stage with survivors and no refuter wired gets a notCovered line saying its findings were not refuted");
});

test("survives-reasoning-not-in-ambiguities", () => {
  assert.fail("not implemented: a refuter's reasoning for 'survives' is not listed as a question for the human in the report's ambiguities");
});
