// Task 114: each surviving finding in a stage report carries its outcome from fix rounds, course-checker verdicts and rollbacks.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildReport } from "../../shared-node/stage-run.mjs";

const STAGE = { name: "code-tdd", status: "active", runId: "wf_1", attempt: 1, startedAt: null };
const LEDGER = { stage: STAGE, stages: [], tests: {}, checkpoints: [] };
const LENS_MAP = { rows: [{ stage: "tdd", lenses: [{ name: "code" }], refute: "none" }] };
const LENS_KEY = "code-tdd.lens.code.r1.a1";
const FIX_KEY = "code-tdd.fix.g1.r2.a1";
const CHECK_KEY = "code-tdd.course-checker.g1.r2.a1";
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

test("survivor-fixed-outcome", () => {
  const dir = artifactsWith({
    [LENS_KEY]: { findings: [FINDING] },
    [FIX_KEY]: {},
    [CHECK_KEY]: { finding_id: "code-1", verdict: "better", mistake: "none", what_went_wrong: "" },
  });

  const { survivors } = buildReport(LEDGER, dir, LENS_MAP);

  assert.equal(survivors.length, 1, JSON.stringify(survivors));
  assert.equal(survivors[0].outcome, "fixed", JSON.stringify(survivors[0]));
});

test("survivor-rolled-back-outcome", () => {
  // A rolled-back fix was moved to rejected/, so no fix return stands; only the ledger remembers it.
  const dir = artifactsWith({
    [LENS_KEY]: { findings: [FINDING] },
    [CHECK_KEY]: { finding_id: "code-1", verdict: "wrong-direction", mistake: "none", what_went_wrong: "" },
  });
  const ledger = { ...LEDGER, fixes: { rollbacks: [{ key: FIX_KEY, kind: "fix-commit", ref: null, sha: null, base: null }], hookRefusals: [], untrackedAtStart: {} } };

  const { survivors } = buildReport(ledger, dir, LENS_MAP);

  assert.equal(survivors.length, 1, JSON.stringify(survivors));
  assert.equal(survivors[0].outcome, "rolled back", JSON.stringify(survivors[0]));
});

test("survivor-untouched-outcome", () => {
  const dir = artifactsWith({ [LENS_KEY]: { findings: [FINDING] } });

  const { survivors } = buildReport(LEDGER, dir, LENS_MAP);

  assert.equal(survivors.length, 1, JSON.stringify(survivors));
  assert.equal(survivors[0].outcome, "left as is", JSON.stringify(survivors[0]));
});

test("course-checker-better-verdict-used", () => {
  const intakeLedger = { ...LEDGER, stage: { ...STAGE, name: "intake" } };
  const intakeLensMap = { rows: [{ stage: "intake", lenses: [{ name: "classification" }], refute: "none" }] };
  const intakeFinding = { focus: "classification", rule: "r", severity: "high", kind: "fix-here", claim: "the type does not fit the task text", where: "task.md:1" };
  const dir = artifactsWith({
    "intake.lens.classification.r1.a1": { findings: [intakeFinding] },
    "intake.fix.g1.r2.a1": {},
    "intake.course-checker.g1.r2.a1": { finding_id: "classification-1", verdict: "better", mistake: "none", what_went_wrong: "" },
  });

  const { survivors } = buildReport(intakeLedger, dir, intakeLensMap);

  assert.equal(survivors.length, 1, JSON.stringify(survivors));
  assert.equal(survivors[0].outcome, "fixed", JSON.stringify(survivors[0]));
});
