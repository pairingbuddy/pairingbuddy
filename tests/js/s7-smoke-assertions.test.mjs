// Scenario: smoke S7 asserts stage and gate order on a tiny plan, and that re-plan leaves checked tasks identical,
// within the $6 cap. Only the assertion code and the runner registration are tested here; the live run is a final check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const STAGE_NAMES = ["plan-architecture", "decompose-tracer-bullets", "sequence-tasks", "plan-check", "plan-done"];
const doneStage = (name, attempt = 1) => ({ name, status: "done", attempt });
const loadS7 = () => import("../smoke/s7.mjs").catch(() => null);

test("s7-order-check-passes-expected-order", async () => {
  const s7 = await loadS7();
  assert.ok(s7, "tests/smoke/s7.mjs exists and exports assertOrder");
  const ledger = { kind: "plan", stages: STAGE_NAMES.map((name) => doneStage(name)), gates: ["G:plan-done"] };

  const check = () => s7.assertOrder(ledger);

  assert.doesNotThrow(check, "a ledger whose stages run in planning order and whose last gate is G:plan-done passes");
  assert.deepEqual(check(), { stages: STAGE_NAMES, lastGate: "G:plan-done" }, "the result names the stages in order and the last gate");
});

test("s7-order-check-fails-out-of-order", async () => {
  const s7 = await loadS7();
  assert.ok(s7, "tests/smoke/s7.mjs exists and exports assertOrder");
  const ledgerOf = (names, gates = ["G:plan-done"]) => ({ kind: "plan", stages: names.map((name) => doneStage(name)), gates });
  const swapped = ["plan-architecture", "sequence-tasks", "decompose-tracer-bullets", "plan-check", "plan-done"];
  const missing = STAGE_NAMES.filter((name) => name !== "plan-check");

  const outOfOrder = () => s7.assertOrder(ledgerOf(swapped));
  const missingStage = () => s7.assertOrder(ledgerOf(missing));
  const wrongLastGate = () => s7.assertOrder(ledgerOf(STAGE_NAMES, ["G:plan-done", "G:other"]));

  assert.throws(outOfOrder, /sequence-tasks/, "a swapped stage fails and the message names the stage out of order");
  assert.throws(missingStage, /plan-check/, "a missing stage fails and the message names the missing stage");
  assert.throws(wrongLastGate, /G:other/, "a last gate other than G:plan-done fails and the message names that gate");
});

test("s7-checked-bytes-assertion", async () => {
  const s7 = await loadS7();
  assert.ok(s7, "tests/smoke/s7.mjs exists and exports assertCheckedBytes");
  const checked = ["- [x] **Task 1: Finished work**", "  Files: a.mjs"].join("\n");
  const before = [checked, "- [ ] **Task 2: Open work**", "  Files: b.mjs"].join("\n");
  const replanned = [checked, "- [ ] **Task 2: Open work, rewritten**", "  Files: c.mjs"].join("\n");
  const edited = before.replace("Finished work", "Finished work!");

  const sameBytes = () => s7.assertCheckedBytes(before, replanned);
  const changedBytes = () => s7.assertCheckedBytes(before, edited);

  assert.doesNotThrow(sameBytes, "a re-plan that rewrites only the unchecked task leaves the checked bytes equal and passes");
  assert.throws(changedBytes, /Task 1/, "a re-plan that changes a checked task fails and the message names the task");
});

test("s7-checked-bytes-assertion-rejects-grown-and-shrunk-blocks", async () => {
  const s7 = await loadS7();
  const before = ["### T1", "", "- [x] **Task 1: Finished work**", "  Files: a.mjs", "", "#### PR: Next", "", "- [ ] **Task 2: Open work**"].join("\n");
  const grown = before.replace("  Files: a.mjs", "  Files: a.mjs\n  Extra: line");
  const shrunk = before.replace("\n  Files: a.mjs", "");
  const headingChanged = before.replace("#### PR: Next", "#### PR: Renamed");

  assert.throws(() => s7.assertCheckedBytes(before, grown), /Task 1/, "a checked task that gained a line fails");
  assert.throws(() => s7.assertCheckedBytes(before, shrunk), /Task 1/, "a checked task that lost a line fails");
  assert.doesNotThrow(() => s7.assertCheckedBytes(before, headingChanged), "a changed heading after the task is not part of the checked task");
});

test("s7-pr-lines-stay-assertion", async () => {
  const s7 = await loadS7();
  const after = s7.SAMPLE_PLAN.replace("Add line_total with", "x").replace("Add line_total(price, quantity) to discount.py.", "Rewritten.");
  const dropped = s7.SAMPLE_PLAN.replace("#### PR: Discount fix\n", "");
  const renamed = s7.SAMPLE_PLAN.replace("PR: Discount fix", "PR: Other");

  assert.doesNotThrow(() => s7.assertPrLinesStay(s7.SAMPLE_PLAN, after), "a re-plan that keeps the PR line passes");
  assert.throws(() => s7.assertPrLinesStay(s7.SAMPLE_PLAN, dropped), /PR: Discount fix/, "a dropped PR line fails and the message names it");
  assert.throws(() => s7.assertPrLinesStay(s7.SAMPLE_PLAN, renamed), /PR: Discount fix/, "a changed PR line fails");
});

test("s7-budget-cap-six-dollars", async () => {
  const s7 = await loadS7();
  assert.ok(s7, "tests/smoke/s7.mjs exists and exports S7_BUDGET_USD, parseOptions and assertWithinCap");

  const defaultCap = s7.parseOptions([]).budgetUsd;
  const clampedCap = s7.parseOptions(["--budget-usd", "9"]).budgetUsd;
  const smallerCap = s7.parseOptions(["--budget-usd", "2"]).budgetUsd;
  const atCap = () => s7.assertWithinCap(6);
  const overCap = () => s7.assertWithinCap(6.01);

  assert.equal(s7.S7_BUDGET_USD, 6, "the S7 cap is $6");
  assert.equal(defaultCap, 6, "with no request the run is capped at $6, the value passed as --max-budget-usd");
  assert.equal(clampedCap, 6, "a request above $6 is held at $6");
  assert.equal(smallerCap, 2, "a request below $6 is kept");
  assert.doesNotThrow(atCap, "a run that reports exactly $6 passes");
  assert.throws(overCap, /6\.01/, "a run that reports more than $6 fails and the message names the cost");
});

test("s7-runner-builds-the-asserted-ledger-from-run-snapshots", async () => {
  const s7 = await loadS7();
  assert.ok(s7, "tests/smoke/s7.mjs exists and exports ledgerOfSnapshots");
  const snapshot = (stage, gate = null) => ({ kind: "plan", stage: { name: stage }, needsHuman: gate ? { gate } : null });
  const snapshots = [
    ...STAGE_NAMES.flatMap((name) => [snapshot(name), snapshot(name)]),
    snapshot("plan-done", "G:plan-done"),
    { kind: "code", stage: { name: "code-tdd" }, needsHuman: { gate: "G:other" } },
  ];

  const ledger = s7.ledgerOfSnapshots(snapshots);

  assert.deepEqual(ledger.stages.map(({ name }) => name), STAGE_NAMES, "each plan stage appears once, in the order first seen, and code snapshots are left out");
  assert.deepEqual(ledger.gates, ["G:plan-done"], "the gates are those the plan run asked, in order");
  assert.doesNotThrow(() => s7.assertOrder(ledger), "the built ledger is what assertOrder accepts");
  assert.doesNotThrow(() => s7.assertCheckedBytes(s7.SAMPLE_PLAN, s7.SAMPLE_PLAN), "the sample plan has a checked task for the byte check to hold");
});

test("s7-builds-its-repo-as-new-feature", async (t) => {
  const s7 = await loadS7();
  assert.equal(typeof s7?.makeS7Repo, "function", "tests/smoke/s7.mjs exports makeS7Repo, the function the live run builds its repo with");
  const record = mkdtempSync(join(tmpdir(), "pb-s7-repo-"));
  t.after(() => rmSync(record, { recursive: true, force: true }));

  const { repo } = s7.makeS7Repo(record);

  assert.ok(existsSync(join(repo, "cart.py")), "the repo has the new_feature sample, cart.py");
  assert.equal(readFileSync(join(repo, s7.PLAN_PATH), "utf8"), s7.SAMPLE_PLAN, "docs/plans/discounts.md is SAMPLE_PLAN, byte for byte");
});
