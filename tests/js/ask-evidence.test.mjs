// Every question pb asks about a stop or a hold carries its evidence (what failed, where, the output, what was tried),
// says what each choice does, marks the one pb recommends, and never offers a choice that cannot change the outcome.
// The live asks of 2026-12-16 are the fixtures: "the same tests still fail" with no test named, and a set-aside unit
// whose real question (a line only the human types) hid behind Go on.
import { test } from "node:test";
import assert from "node:assert/strict";

import { ASK_LIMITS, RECOMMENDED, askProblems, bounded, goOnHelps, lineChoices, listBounded, stopEvidence, withoutRecommended } from "../../shared-node/ask-evidence.mjs";
import { byUnblocking, parkedWait } from "../../shared-node/parked-view.mjs";
import { renderQuestionsPage } from "../../shared-node/questions-page.mjs";

const NAMES = ["tests/js/worktree.test.mjs > opens a worktree per unit", "tests/js/worktree.test.mjs > removes it at the end"];
const OUTPUT = [
  "test tests/js/worktree.test.mjs exited 1. Its output:",
  "✖ opens a worktree per unit (12.3ms)",
  "  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:",
  "  'main' !== 'feat/x'",
  "      at TestContext.<anonymous> (file:///repo/tests/js/worktree.test.mjs:42:10)",
  "      at node:internal/test_runner/test:935:25",
].join("\n");
// The stop pb wrote live (cli/pb.mjs stopSameFailures), before it kept the failing tests and the tries on their own.
const LIVE_STOP = {
  reason: "tests-red: x", code: "tests-red", why: "build test by test: the same tests still fail",
  detail: `The build was sent back because the full suite fails, and the build tried to mend them in its code and in its tests, and the same tests still fail: ${NAMES.join(", ")}.`,
  options: ["Read the failing runs in /pb-report and tell the session what to change"], output: OUTPUT,
};
const STOPPED = { id: "002-feat-worktrees-by-default", unit: "T11w Worktrees by default", branch: "feat/worktrees-by-default", kind: "decision", pbBuild: "aaaaaaa1" };
const ledgerStopped = (stop = LIVE_STOP) => ({ stop, needsHuman: null });

test("a stop's evidence names the failing tests, where, the output and what was tried, from the stop record as pb wrote it", () => {
  const evidence = stopEvidence(LIVE_STOP);

  assert.deepEqual(evidence.failed, NAMES);
  assert.deepEqual(evidence.where, ["tests/js/worktree.test.mjs:42"]);
  assert.match(evidence.excerpt, /AssertionError .*'main' !== 'feat\/x'/);
  assert.match(evidence.tried, /tried to mend them in its code and in its tests/);
});

test("a stop that keeps its failing tests and tries on their own is read from them", () => {
  const evidence = stopEvidence({ ...LIVE_STOP, failing: ["a", "b", "c"], tried: "mended twice in code, once in tests" });

  assert.deepEqual(evidence.failed, ["a", "b", "c"]);
  assert.equal(evidence.tried, "mended twice in code, once in tests");
});

test("every part of the evidence is bounded, with an ellipsis where it was cut", () => {
  const many = Array.from({ length: 40 }, (_, i) => `tests/t${i}.py::test_${i}`);
  const evidence = stopEvidence({ ...LIVE_STOP, failing: many, output: `AssertionError: ${"x".repeat(5000)}`, tried: "y".repeat(5000) });

  assert.equal(evidence.failed.length, 40, "the list is kept whole for the page");
  assert.ok(listBounded(evidence.failed, ASK_LIMITS.tests).endsWith("… and 35 more"));
  assert.ok(evidence.excerpt.length <= ASK_LIMITS.excerpt && evidence.excerpt.endsWith("…"));
  assert.ok(bounded(evidence.tried, ASK_LIMITS.tried).length <= ASK_LIMITS.tried);
});

test("Go on is no choice when it would replay the same failure: same pb, same code, a stop a rerun repeats", () => {
  assert.equal(goOnHelps({ entry: STOPPED, stop: LIVE_STOP, build: "aaaaaaa1" }).helps, false);
  assert.equal(goOnHelps({ entry: STOPPED, stop: LIVE_STOP, build: null }).helps, false, "an unknown build is no change");
  assert.equal(goOnHelps({ entry: STOPPED, stop: LIVE_STOP, build: "bbbbbbb2" }).helps, true, "pb changed since the stop");
  assert.equal(goOnHelps({ entry: STOPPED, stop: { code: "check-failed", why: "a runner did not start" }, build: "aaaaaaa1" }).helps, true, "a rerun once the cause is fixed can pass");
});

test("the live stop asks with its evidence, no Go on, and typed guidance recommended with why", () => {
  const wait = parkedWait(STOPPED, ledgerStopped(), { build: "aaaaaaa1" });

  assert.deepEqual(askProblems(wait), []);
  assert.ok(!wait.options.some((option) => /go on/i.test(option)), `Go on replays the failure: ${wait.options}`);
  assert.match(wait.ask, /opens a worktree per unit/);
  assert.match(wait.ask, /tests\/js\/worktree\.test\.mjs:42/);
  assert.match(wait.ask, /AssertionError/);
  assert.match(wait.ask, /Tried: .*code and in its tests/);
  assert.match(wait.ask, new RegExp(`Type what should change${RECOMMENDED.replace(/[()]/g, "\\$&")}: `));
  assert.ok(wait.typed.word.length > 0);
});

test("pb changed since the stop: the ask recommends Go on and says why", () => {
  const wait = parkedWait({ ...STOPPED, pbBuild: "aaaaaaa1" }, ledgerStopped(), { build: "bbbbbbb2" });

  assert.equal(wait, null, "pb takes it up once on the new build before asking anyone");
});

// The family: whatever stop or hold the unit is parked on, the ask carries what failed, what was tried and what each
// choice does; it never offers skipping a test.
const HOLDS = [
  { name: "the same tests still fail", entry: STOPPED, ledger: ledgerStopped() },
  { name: "tests not built", entry: STOPPED, ledger: ledgerStopped({ code: "tests-not-built", why: "build test by test: tests not built", detail: "The build was about to finish with tests of this task not built (t1, t2): they were sent back to their RED and GREEN once in this attempt and are still not done." }) },
  { name: "a step blocked", entry: STOPPED, ledger: ledgerStopped({ code: "blocked", why: "review: blocked", detail: "the step said twice it is blocked on a missing secret" }) },
  { name: "a runner that did not start", entry: STOPPED, ledger: ledgerStopped({ code: "check-failed", why: "pb's check failed", detail: "the runner node could not start: ENOENT" }) },
  { name: "a stop with only a reason", entry: STOPPED, ledger: ledgerStopped({ code: "step-failed", reason: "step-failed: x" }) },
  { name: "pb's own loop, retries spent", entry: { ...STOPPED, held: true, selfFault: true, failureKey: "loop", offered: ["failure:loop"], failure: "pb named the same step 3 times and the run did not move" }, ledger: { stop: null, needsHuman: null } },
  { name: "a hold with no run left", entry: { ...STOPPED, held: true, why: "pb refused a step" }, ledger: null },
];

for (const { name, entry, ledger } of HOLDS) {
  test(`the ask for a unit parked on ${name} carries its evidence and what each choice does`, () => {
    const wait = parkedWait(entry, ledger, { build: entry.pbBuild });

    assert.ok(wait !== null, "the human is asked");
    assert.deepEqual(askProblems(wait), []);
    assert.ok(!/skip (the|this|that|a) test/i.test(wait.ask), "no ask offers skipping a test");
  });
}

test("askProblems refuses an ask that lacks what failed, what was tried, or what a choice does", () => {
  const bare = { kind: "decision", ask: "x", options: ["Go on"], evidence: { failed: [], tried: "" }, choices: [{ label: "Go on" }] };

  assert.deepEqual(askProblems(bare), ["what failed", "what was tried", 'what "Go on" does']);
});

// The live wrapper: a unit set aside on a line only the human types showed Go on, which answers nothing.
const CONFIG_REFUSAL = {
  verb: "test",
  message: "test-config.json changed since the run pinned it (sha abc → def). If the change is right, type ! pb human accept; else put the file back.",
  lines: ["! pb human accept"],
  diff: "-  \"timeout_seconds\": 60\n+  \"timeout_seconds\": 600",
  at: "2026-12-16T10:00:00.000Z",
};
const ASIDE = { id: "003-t9a-one-exploration", unit: "T9a One exploration", kind: "decision", held: true, failure: "pb handed the human a line only they type", pbBuild: "aaaaaaa1" };

test("a unit set aside on a line only the human types asks that question, with its real answers and the diff", () => {
  const wait = parkedWait(ASIDE, { stop: null, needsHuman: null }, { build: "aaaaaaa1", refusal: CONFIG_REFUSAL });

  assert.deepEqual(askProblems(wait), []);
  assert.ok(!wait.options.includes("Go on"), `no wrapper: ${wait.options}`);
  assert.deepEqual(wait.options, ["Accept"]);
  assert.match(wait.ask, /test-config\.json changed since the run pinned it/);
  assert.match(wait.ask, /\+ {2}"timeout_seconds": 600/);
  assert.match(wait.ask, /Accept: pb runs pb human accept for this unit/);
});

test("each line the refusal hands the human is a choice, named for its verb and wired to that line", () => {
  const choices = lineChoices({ lines: ["! pb human config keep 2", "! pb human config reverse 2", "! pb human take-base"] });

  assert.deepEqual(choices.map(({ label, word, argv }) => ({ label, word, argv })), [
    { label: "Keep it", word: "keep-it", argv: ["config", "keep", "2"] },
    { label: "Reverse it", word: "reverse-it", argv: ["config", "reverse", "2"] },
    { label: "Take the base in", word: "take-the-base-in", argv: ["take-base"] },
  ]);
});

test("a line that is no pb human verb is no choice: pb runs only its own human verbs", () => {
  assert.deepEqual(lineChoices({ lines: ["! rm -rf /", "! pb unit park"] }), []);
});

// Live, 2026-12-16: a parked unit opened from its pull request was named by its branch, "feat/worktrees-by-default".
const PLAN = "### T11w: Worktrees by default\n\n#### PR: T11w Worktrees by default\n\nPR: https://github.com/o/r/pull/159 branch: feat/worktrees-by-default\n\n- [x] Task 1: x\n";

test("a parked unit is named by its plan unit, found by the PR: line that names its branch, never by a bare branch", () => {
  const byBranch = { id: "002-feat-worktrees-by-default", unit: null, branch: "feat/worktrees-by-default", kind: "decision", pbBuild: "a" };

  assert.equal(parkedWait(byBranch, ledgerStopped(), { build: "a", planText: PLAN }).unit, "T11w Worktrees by default");
  assert.equal(parkedWait({ ...byBranch, unit: "feat-worktrees-by-default" }, ledgerStopped(), { build: "a", planText: PLAN }).unit, "T11w Worktrees by default", "a unit name that is only the branch's slug");
  assert.equal(parkedWait({ ...byBranch, unit: "T12a Export" }, ledgerStopped(), { build: "a", planText: PLAN }).unit, "T12a Export", "its own name stands");
});

// /pb-questions asks first what unblocks most work.
const CHAIN_PLAN = [
  "## Tasks", "",
  "### T1: Import", "", "- [ ] **Task 1: import**", "",
  "### T2: Export", "", "- [ ] **Task 2: export**", "",
  "### T3: Report", "", "Depends on: T2: Export", "", "- [ ] **Task 3: report**", "",
  "### T4: Share", "", "Depends on: T3: Report", "", "- [ ] **Task 4: share**", "",
].join("\n");

test("parked asks come in the order of how much work each answer unblocks, the queue's order among equals", () => {
  const waits = [{ unit: "T1: Import" }, { unit: "T3: Report" }, { unit: "T2: Export" }];

  assert.deepEqual(byUnblocking(waits, CHAIN_PLAN).map(({ unit }) => unit), ["T2: Export", "T3: Report", "T1: Import"]);
  assert.deepEqual(byUnblocking(waits, null).map(({ unit }) => unit), ["T1: Import", "T3: Report", "T2: Export"], "with no plan, the queue's order");
});

test("the questions page shows a parked unit's evidence whole, where the dialog bounds it", () => {
  const many = Array.from({ length: 12 }, (_, i) => `tests/t${i}.py::test_${i}`);
  const wait = parkedWait(STOPPED, ledgerStopped({ ...LIVE_STOP, failing: many }), { build: "aaaaaaa1" });

  const html = renderQuestionsPage({ unit: null, parked: [wait] });

  assert.match(wait.ask, /… and 7 more/);
  for (const name of many) assert.ok(html.includes(name), `${name} is not on the page`);
});

test("a recommended label reads back as its plain choice", () => {
  assert.equal(withoutRecommended(`Go on${RECOMMENDED}`), "Go on");
  assert.equal(withoutRecommended("Accept"), "Accept");
});
