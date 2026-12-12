// Scenario run-reports-survive-worktree-removal: the tap's keep-local closes the unit's worktree and keeps the report in the root.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { keepLocalThroughTap, readUnitRecord } from "./publish-fixture.mjs";
import { changeLedger, publishRun } from "./publishable-unit-fixture.mjs";

test("reports-kept-after-tap-keep-local-removes-worktree", () => {
  const { repo } = publishRun({ approve: false });
  const runId = "publish-run-tap-keep-local";
  changeLedger(repo, () => ({ runId }));
  const { branch, baseSha, worktree } = readUnitRecord(repo);
  assert.equal(worktree, repo.dir, "setup: the publish run runs in the worktree pb unit open made");
  assert.ok(existsSync(worktree), "setup: the worktree exists before the tap records keep local");

  keepLocalThroughTap(repo);

  assert.equal(existsSync(worktree), false, "the tap's keep local removed the unit's worktree");
  const kept = join(repo.rootDir, ".pairingbuddy", "reports", "runs", runId);
  assert.equal(JSON.parse(readFileSync(join(kept, "ledger.json"), "utf8")).kind, "publish", "the ended run's ledger is in the root's .pairingbuddy/reports/runs");
  const { endedAt: _endedAt, ...named } = JSON.parse(readFileSync(join(kept, "kept.json"), "utf8"));
  assert.deepEqual(named, { unit: `${branch} ${baseSha}` }, "its kept.json names the unit");
});
