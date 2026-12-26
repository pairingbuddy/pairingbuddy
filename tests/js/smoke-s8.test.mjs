import { test } from "node:test";
import assert from "node:assert/strict";
// Loaded dynamically so a missing module fails each test on its assertion, not the whole file at load.
const s8 = await import("../smoke/s8.mjs").catch(() => ({}));

// Tests for the pure assertion helpers of the S8 smoke (tests/smoke/s8.mjs).

const explorationRuns = (exploration) => ["design-domain", "design-build"].map((stage) => ({ exploration, stage }));
const finalGallery = { exploration: "bold", stage: "design-gallery" };

test("s8-runs-in-sequence-accepted", () => {
  const explorations = ["calm", "bold"];
  const runs = [...explorationRuns("calm"), ...explorationRuns("bold"), finalGallery];

  assert.equal(typeof s8.assertExplorationsInSequence, "function", "tests/smoke/s8.mjs exports assertExplorationsInSequence");

  const result = s8.assertExplorationsInSequence({ explorations, runs });

  assert.deepEqual(result, { count: 2, explorations: ["calm", "bold"] }, "each exploration ran design-domain and design-build in turn and one design-gallery ran last, so the check passes and reports both");
});

test("s8-rejects-missing-stage", () => {
  const explorations = ["calm", "bold"];
  const skipped = [...explorationRuns("calm"), { exploration: "bold", stage: "design-domain" }, finalGallery];

  assert.equal(typeof s8.assertExplorationsInSequence, "function", "tests/smoke/s8.mjs exports assertExplorationsInSequence");

  assert.throws(
    () => s8.assertExplorationsInSequence({ explorations, runs: skipped }),
    /exploration bold ran design-build 0 times/,
    "an exploration that skipped a stage fails the check, naming the exploration, the stage and the 0 count",
  );
});

test("s8-rejects-repeated-stage", () => {
  const explorations = ["calm", "bold"];
  const repeated = [...explorationRuns("calm"), ...explorationRuns("bold"), { exploration: "bold", stage: "design-build" }, finalGallery];

  assert.equal(typeof s8.assertExplorationsInSequence, "function", "tests/smoke/s8.mjs exports assertExplorationsInSequence");

  assert.throws(
    () => s8.assertExplorationsInSequence({ explorations, runs: repeated }),
    /exploration bold ran design-build 2 times/,
    "an exploration that ran a stage twice fails the check, naming the exploration, the stage and the 2 count",
  );
});

test("s8-rejects-interleaved-runs", () => {
  const explorations = ["calm", "bold"];
  const [calmDomain, calmBuild] = explorationRuns("calm");
  const [boldDomain, boldBuild] = explorationRuns("bold");
  const interleaved = [calmDomain, boldDomain, calmBuild, boldBuild, finalGallery];

  assert.equal(typeof s8.assertExplorationsInSequence, "function", "tests/smoke/s8.mjs exports assertExplorationsInSequence");

  assert.throws(
    () => s8.assertExplorationsInSequence({ explorations, runs: interleaved }),
    /ran interleaved/,
    "explorations whose stages alternate fail the check, since they must run one after another",
  );
});

test("s8-iterate-asks-in-auto", () => {
  const ledger = {
    policy: { mode: "auto" },
    needsHuman: { gate: "G:iterate" },
  };

  const result = s8.assertIterateAsksInAuto(ledger);

  assert.deepEqual(result, { gate: "G:iterate", mode: "auto" }, "under auto, with needsHuman at G:iterate, the check passes and reports the gate and the mode");
});

test("s8-rejects-gallery-not-once-or-not-last", () => {
  const explorations = ["calm", "bold"];
  const both = [...explorationRuns("calm"), ...explorationRuns("bold")];
  const check = (runs) => () => s8.assertExplorationsInSequence({ explorations, runs });

  assert.throws(check(both), /ran design-gallery 0 times/, "a run with no gallery fails");
  assert.throws(check([...both, finalGallery, finalGallery]), /ran design-gallery 2 times/, "a run with two galleries fails");
  assert.throws(check([...explorationRuns("calm"), finalGallery, ...explorationRuns("bold")]), /was not the last stage run/, "a gallery before the last exploration fails");
});

test("s8-reads-design-runs-from-workflow-calls", () => {
  const call = (name, args) => ({ type: "tool_use", name: "Workflow", input: { name, args } });
  const content = [call("pairingbuddy:design-domain", { name: "calm" }), call("pairingbuddy:intake", {}), { type: "text", text: "building" }];
  const stream = [{ event: { type: "user" } }, { event: { type: "assistant", message: { content } } }];

  const runs = s8.designRunsOf(stream);

  assert.deepEqual(runs, [{ exploration: "calm", stage: "design-domain" }], "only the design stage Workflow calls count, with the exploration they were started for");
});

test("s8-rejects-iterate-auto-passed", () => {
  const ledger = {
    policy: { mode: "auto" },
    gates: { "G:iterate": { source: "auto" } },
  };

  assert.equal(typeof s8.assertIterateAsksInAuto, "function", "tests/smoke/s8.mjs exports assertIterateAsksInAuto");

  assert.throws(
    () => s8.assertIterateAsksInAuto(ledger),
    /G:iterate passed without a human answer under auto/,
    "a ledger where G:iterate passed on the auto policy, with no human answer, fails the check",
  );
});

test("s8-no-publish-stage-accepted", () => {
  const run = {
    stages: ["design-domain", "design-build", "design-gallery"],
    runKinds: ["design"],
    calls: ["git status", "git log"],
  };

  assert.equal(typeof s8.assertNoPublishStage, "function", "tests/smoke/s8.mjs exports assertNoPublishStage");

  const result = s8.assertNoPublishStage(run);

  assert.deepEqual(result, { stages: run.stages, runKinds: run.runKinds }, "a run with no publish stage, no publish run and no gh pr create call passes and reports its stages and run kinds");
});

const cleanRun = { stages: ["design-domain", "design-build", "design-gallery"], runKinds: ["design"], calls: ["git status"] };

test("s8-rejects-publish-stage", () => {
  const withPublishStage = { ...cleanRun, stages: [...cleanRun.stages, "publish"] };

  assert.throws(() => s8.assertNoPublishStage(withPublishStage), /publish stage/, "a run with a publish stage fails the no-publish check");
});

test("s8-rejects-publish-run", () => {
  const withPublishRun = { ...cleanRun, runKinds: ["design", "publish"] };

  assert.throws(() => s8.assertNoPublishStage(withPublishRun), /publish run/, "a run with a publish run kind fails the no-publish check");
});

test("s8-rejects-gh-pr-create", () => {
  const withPrCreate = { ...cleanRun, calls: ["git status", "gh pr create --title x"] };

  assert.throws(() => s8.assertNoPublishStage(withPrCreate), /gh pr create/, "a run that called gh pr create fails the no-publish check");
});

test("s8-spend-cap-clamped", () => {
  assert.equal(typeof s8.parseOptions, "function", "tests/smoke/s8.mjs exports parseOptions");
  assert.equal(typeof s8.S8_BUDGET_USD, "number", "tests/smoke/s8.mjs exports S8_BUDGET_USD, its spend cap");

  const above = s8.parseOptions(["--budget-usd", "100"]);
  const below = s8.parseOptions(["--budget-usd", "3"]);

  assert.equal(above.budgetUsd, s8.S8_BUDGET_USD, "a requested budget above the cap is held at the cap");
  assert.equal(below.budgetUsd, 3, "a requested budget below the cap stays as asked, so the cap is a clamp and not a constant");
});

test("s8-rejects-spend-over-cap", () => {
  assert.equal(typeof s8.assertSpendWithinCap, "function", "tests/smoke/s8.mjs exports assertSpendWithinCap");

  assert.throws(
    () => s8.assertSpendWithinCap({ spent: 6.5, total: 6 }),
    /S8 spent \$6\.5000, over the \$6 cap/,
    "a run that spent $6.50 against a $6 cap fails the check, naming the spend and the cap",
  );
});
