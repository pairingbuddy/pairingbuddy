// Safeguards for shared-node/stage-graph.mjs: evidence for a stage outside the graph throws, withStageStatus leaves another
// current stage alone, and a file name that is no key reads as null.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { evidenceFor, loadStages, returnFileKey, withStageStatus } from "../../shared-node/stages.mjs";

const contract = loadStages(fileURLToPath(new URL("../..", import.meta.url)));

test("evidence-for-a-stage-outside-the-graph-throws", () => {
  assert.throws(() => evidenceFor(contract, "bug_fix", "nope"), { message: "stage nope is not in the bug_fix graph" });
});

test("with-stage-status-leaves-another-current-stage-alone", () => {
  const ledger = { stage: { name: "code-tdd", status: "active" }, stages: [{ name: "code-scenarios", status: "done" }] };

  const changed = withStageStatus(ledger, "code-scenarios", "redo");

  assert.deepEqual(changed.stage, { name: "code-tdd", status: "active" });
  assert.deepEqual(changed.stages, [{ name: "code-scenarios", status: "redo" }]);
});

test("file-name-that-is-no-key-reads-as-null", () => {
  assert.equal(returnFileKey("notes.json"), null);
});

// Scenario: empty-handoffs. A stage sent back after a later stage ran starts again past its own last attempt, so its new
// returns never land on the keys of the old ones.
test("next-attempt-of-a-stage-sent-back-is-past-its-own-last-attempt", async () => {
  const { nextAttempt } = await import("../../shared-node/stage-graph.mjs");
  const ledger = {
    stage: { name: "code-tdd", status: "failed", runId: "wf_2", attempt: 1, startedAt: null },
    stages: [{ name: "code-scenarios", status: "redo", attempt: 2 }, { name: "code-tdd", status: "failed", attempt: 1 }],
  };

  assert.equal(nextAttempt(ledger, "code-scenarios"), 3);
  assert.equal(nextAttempt(ledger, "code-tdd"), 2, "the current stage still goes one past its attempt");
  assert.equal(nextAttempt(ledger, "code-safety-net"), 1, "a stage never run starts at 1");
});
