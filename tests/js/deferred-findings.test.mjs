// The low findings a build's per-cycle reviews left unfixed (cycleFixSides) are kept for the safety net: pb reads them from
// the cycles' recorded lens returns at the build's finish (ledger lenses.deferred), and the safety net's snapshot hands
// them to its review in the corpus (.pairingbuddy/run/deferred-findings.json).
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { deferredOfBuild } from "../../shared-node/stage-run.mjs";
import { makeRepo, pb } from "./cli-repo-fixture.mjs";

const dirs = [];
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function artifactsWith(returns) {
  const dir = mkdtempSync(join(tmpdir(), "pb-deferred-"));
  dirs.push(dir);
  for (const [key, findings] of Object.entries(returns)) writeFileSync(join(dir, `${key}.json`), JSON.stringify({ pb_key: key, ambiguity: null, focus_changes: [], ...(findings === null ? {} : { findings }) }));
  return dir;
}

const finding = (focus, severity, claim = `${severity} ${focus}`) => ({ focus, rule: "r", severity, kind: "fix-here", title: claim, claim, where: "src/a.mjs:1" });
const kept = ({ focus, rule, severity, title, claim, where }) => ({ focus, rule, severity, title, claim, where });

test("the build's deferred findings are each cycle's all-low sides, from the latest round of its review", () => {
  const dir = artifactsWith({
    "code-tdd.lens.t1.r1.a1": [finding("test-quality", "low"), finding("code-smell", "low")],
    "code-tdd.lens.t2.r1.a1": [finding("code-smell", "medium"), finding("code-smell", "low", "a second smell"), finding("test-level", "low")],
    "code-tdd.lens.t3.r1.a1": null,
    "code-tdd.lens.t3.r2.a1": [finding("code-smell", "low")],
    "code-tdd.lens.t4.r1.a1": [],
    "code-tdd.lens.t4-part2.r1.a1": [finding("design-fit", "low")],
    "code-safety-net.lens.tests.r1.a1": [finding("test-quality", "low")],
  });

  const deferred = deferredOfBuild(dir);

  assert.deepEqual(deferred, [
    { attempt: 1, item: "t1", findings: [kept(finding("test-quality", "low")), kept(finding("code-smell", "low"))] },
    { attempt: 1, item: "t2", findings: [kept(finding("test-level", "low"))] },
    { attempt: 1, item: "t3", findings: [kept(finding("code-smell", "low"))] },
    { attempt: 1, item: "t4", findings: [kept(finding("design-fit", "low"))] },
  ]);
});

test("a build whose cycles found nothing low, or ran no review, defers nothing", () => {
  assert.deepEqual(deferredOfBuild(artifactsWith({ "code-tdd.lens.t1.r1.a1": [finding("code-smell", "high")] })), []);
  assert.deepEqual(deferredOfBuild(artifactsWith({})), []);
});

const SAFETY_NET = { name: "code-safety-net", status: "active", runId: "wf_1", attempt: 1, startedAt: null };
const DEFERRED = ".pairingbuddy/run/deferred-findings.json";

test("the safety net's snapshot hands the deferred findings to its review first in the corpus, and none when there are none", () => {
  const deferred = [{ attempt: 1, item: "t1", findings: [kept(finding("code-smell", "low"))] }];
  const withDeferred = makeRepo({ openTask: true, remote: true, ledger: { stage: SAFETY_NET, lenses: { deferred } } });
  const without = makeRepo({ openTask: true, remote: true, ledger: { stage: SAFETY_NET } });
  for (const repo of [withDeferred, without]) assert.equal(pb(repo, "unit", "open", "--type", "feat", "--slug", "x").code, 0);

  const given = pb(withDeferred, "snapshot");
  const none = pb(without, "snapshot");

  assert.equal(given.code, 0, given.stderr);
  assert.equal(JSON.parse(given.stdout).paths[0], DEFERRED);
  assert.deepEqual(JSON.parse(readFileSync(join(withDeferred.dir, DEFERRED), "utf8")).deferred, deferred);
  assert.equal(JSON.parse(none.stdout).paths.includes(DEFERRED), false);
});
