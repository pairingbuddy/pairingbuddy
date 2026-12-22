// Safeguards for shared-node/stage-run.mjs: tests:cycle is the build end's fact, and a return that cannot be read counts in the report as an empty return.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadStages } from "../../shared-node/stages.mjs";
import { buildReport, finishProblems } from "../../shared-node/stage-run.mjs";

const contract = loadStages(fileURLToPath(new URL("../..", import.meta.url)));
const artifactsDir = () => mkdtempSync(join(tmpdir(), "stage-run-safeguards-"));
const tddLedger = () => ({ taskType: "bug_fix", stage: { name: "code-tdd", status: "active", runId: "wf_1", attempt: 1 }, stages: [], tests: {}, checkpoints: [] });

// Which tests stand through RED and GREEN is the build end's own fact (pb's testsToRebuild, which rebuilds or stops on
// them before the finish): the finish reads no test list of its own for tests:cycle, so it never stops on one.
test("tests-cycle-is-the-build-ends-own-fact", () => {
  const problems = finishProblems(contract, tddLedger(), artifactsDir(), "abc");

  assert.ok(problems.every((problem) => !problem.startsWith("tests:cycle")), problems.join("\n"));
});

test("unreadable-return-counts-as-an-empty-return", () => {
  const dir = artifactsDir();
  writeFileSync(join(dir, "code-tdd.create-test-placeholders.-.r1.a1.json"), "{ not json");

  const report = buildReport(tddLedger(), dir);

  assert.deepEqual(report.ran.returns, ["code-tdd.create-test-placeholders.-.r1.a1"]);
  assert.deepEqual(report.ambiguities, []);
  assert.equal(report.spend.agents, 1);
});
