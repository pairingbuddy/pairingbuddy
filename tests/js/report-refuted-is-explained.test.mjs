// Task 114: a stage report says what was refuted and why, and says so when nothing was attacked.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildReport } from "../../shared-node/stage-run.mjs";
import { violations } from "./schema-check.mjs";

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
  const schema = JSON.parse(readFileSync(new URL("../../contracts/schemas/refuter-verdict.schema.json", import.meta.url), "utf8"));
  const agent = readFileSync(new URL("../../agents/refuter.md", import.meta.url), "utf8");
  const output = agent.slice(agent.indexOf("## Output"));
  const complete = { pb_key: "k", finding_id: "code-1", verdict: "refuted", reason: "the helper rounds half up", ambiguity: null, not_checked: null };
  const { reason, ...withoutReason } = complete;

  assert.ok(schema.required.includes("reason"), "the schema requires reason");
  assert.deepEqual(violations(schema, complete), [], "a verdict with a reason is valid");
  assert.notDeepEqual(violations(schema, withoutReason), [], "a verdict without a reason fails");
  assert.match(output, /"reason"\s*:/, "the refuter agent's inline output schema names reason");
});

test("no-refuter-stage-says-not-refuted", () => {
  const dir = artifactsWith({ "code-tdd.lens.code.r1.a1": { findings: [FINDING] } });
  const nonRefutingMap = { rows: [{ ...REFUTING_MAP.rows[0], refute: "none" }] };

  const { survivors, notCovered } = buildReport(LEDGER, dir, nonRefutingMap);

  assert.equal(survivors.length, 1, JSON.stringify(survivors));
  assert.ok(notCovered.some((line) => /not refuted/i.test(line)), JSON.stringify(notCovered));
});

test("survives-reasoning-not-in-ambiguities", () => {
  const reason = "the attack found the rounding is done by a helper that rounds half up, and the claim still holds";
  const dir = artifactsWith({
    "code-tdd.lens.code.r1.a1": { findings: [FINDING] },
    "code-tdd.refuter.code-1.r1.a1": { finding_id: "code-1", verdict: "survives", reason, ambiguity: null, not_checked: null },
  });

  const { survivors, ambiguities } = buildReport(LEDGER, dir, REFUTING_MAP);

  assert.equal(survivors.length, 1, JSON.stringify(survivors));
  assert.deepEqual(ambiguities, [], `the reasoning is not a question for the human: ${JSON.stringify(ambiguities)}`);
  assert.ok(!JSON.stringify(ambiguities).includes(reason), "the reasoning text is absent from the ambiguities");
});
