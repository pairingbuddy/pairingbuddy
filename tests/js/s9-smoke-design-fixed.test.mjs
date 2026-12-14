// Task 114: the S9 smoke no longer has the three design flaws the critique found.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./pb-in-process.mjs";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as s9 from "../smoke/s9.mjs";

const FORCE_RED = join(dirname(fileURLToPath(import.meta.url)), "..", "smoke", "force-red.mjs");

const task2Of = (plan) => plan.split(/- \[ \] \*\*Task 2:/)[1] ?? "";

test("s9-task-2-independent-or-stacked", () => {
  const plan = s9.SAMPLE_FILES?.[s9.PLAN_PATH] ?? "";

  const task2 = task2Of(plan);

  const usesTask1Code = /apply_discount/.test(task2);
  const declaresDependency = /depends on:?\s*(\*\*)?Task 1/i.test(task2);
  assert.ok(task2.length > 0, "the S9 sample plan is exported as SAMPLE_FILES and holds a Task 2");
  assert.ok(!usesTask1Code || declaresDependency, "Task 2 does not use Task 1's apply_discount, or it declares 'Depends on: Task 1' so the unit stacks and the classifier is not unsure");
});

test("s9-unit-count-from-plan-tasks", () => {
  const planBeforeTheRun = s9.SAMPLE_FILES?.[s9.PLAN_PATH] ?? "";
  const planWithOnePrLine = `${planBeforeTheRun}\nPR: https://example.test/pr/1 branch: unit-1\n`;

  const before = s9.plannedUnitsOf?.(planBeforeTheRun);
  const withPrLine = s9.plannedUnitsOf?.(planWithOnePrLine);

  assert.equal(typeof s9.plannedUnitsOf, "function", "s9 exports plannedUnitsOf(plan), the units the plan's tasks name");
  assert.equal(before?.length, 2, "the plan names two tasks, so two planned units, before any PR line exists");
  assert.equal(withPrLine?.length, 2, "PR lines written after the run do not change the planned unit count");
});

test("s9-partial-publish-fails-check", () => {
  const planned = s9.plannedUnitsOf?.(s9.SAMPLE_FILES?.[s9.PLAN_PATH] ?? "") ?? [];
  const units = planned.map(({ unit }, i) => ({ unit, branch: `unit-${i + 1}` }));
  const onePublished = [{ argv: ["pr", "create", "--draft", "--head", "unit-1"] }];
  const remoteRefs = ["refs/heads/unit-1 abc123"];

  const draftCheck = () => s9.summarizeDraftPrs({ creates: onePublished, units });
  const remoteCheck = () => s9.assertUnitsOnRemote?.({ units, remoteRefs });

  assert.equal(units.length, 2, "the plan names two planned units");
  assert.throws(draftCheck, /expected 2 pr creates, saw 1/, "one draft PR for two planned units fails the one-draft-per-unit check");
  assert.equal(typeof s9.assertUnitsOnRemote, "function", "s9 exports assertUnitsOnRemote({ units, remoteRefs }), the remote-branch check as a function");
  assert.throws(remoteCheck, /unit-2|1 of the 2/, "one pushed branch for two planned units fails the remote-branch check");
});

test("s9-forced-stop-does-not-need-survivor", () => {
  const repo = mkdtempSync(join(tmpdir(), "s9-forced-stop-"));
  const task = join(repo, ".pairingbuddy", "run", "task");
  mkdirSync(join(task, "artifacts"), { recursive: true });
  writeFileSync(join(task, "ledger.json"), JSON.stringify({ stage: { name: "code-tdd" } }));
  const marker = join(repo, "force-red.marker");
  const realCommand = [process.execPath, "-e", "process.exit(0)"];

  const run = spawnSync(process.execPath, [FORCE_RED, "--always", marker, ...realCommand], { cwd: repo, encoding: "utf8" });

  assert.equal(run.status, 1, "with --always, a test run on the TDD stage goes red although no safety-net fix return exists");
  assert.ok(existsSync(marker), "the forced red run leaves its marker");
});

test("s9-forced-stop-says-session-stopped", () => {
  const stoppedSummary = "Session stopped\n2 units planned, 0 published";
  const completeSummary = "Session complete\n2 units published";
  const silentSummary = "2 units planned";
  const refs = ["refs/heads/main abc123"];

  const stopped = () => s9.assertForcedStopSummary({ summary: stoppedSummary });
  const complete = () => s9.assertForcedStopSummary({ summary: completeSummary });
  const silent = () => s9.assertForcedStopSummary({ summary: silentSummary });
  const noBranchPushed = () => s9.assertForcedStopLocal({ remote: { before: refs, after: refs }, local: { branch: "unit-1", aheadOfRemote: 1 }, creates: [] });
  const branchPushed = () => s9.assertForcedStopLocal({ remote: { before: refs, after: [...refs, "refs/heads/unit-1 def456"] }, local: { branch: "unit-1", aheadOfRemote: 0 }, creates: [] });

  assert.doesNotThrow(stopped, "a summary that says 'Session stopped' passes the forced-stop check");
  assert.throws(complete, /Session complete/, "a summary that says 'Session complete' fails the forced-stop check");
  assert.throws(silent, /Session stopped/, "a summary without 'Session stopped' fails the forced-stop check");
  assert.doesNotThrow(noBranchPushed, "no unit branch pushed to the remote passes the check");
  assert.throws(branchPushed, /pushed a ref to the remote/, "a unit branch pushed to the remote fails the check");
});
