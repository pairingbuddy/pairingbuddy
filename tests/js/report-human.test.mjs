// Scenario report-leads-with-what-you-need: the report opens with where the task is, what needs the human, what was done and
// what changed in plan or scope; how it ran is kept whole, closed, at the bottom. Read on a real task pb kept (the
// ended-task fixture, trimmed from a watched run).
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { renderReport } from "../../shared-node/report.mjs";
import { taskRuns } from "../../shared-node/task-runs.mjs";
import { withStall } from "../../shared-node/stall.mjs";
import { CHANGED, CODE_RUN, KEPT_FILES } from "../../mod/fixtures/ended-task/index.ts";
import { cardsOf, headerOf, recordedReportInput, sectionOf, spentOf, textOf } from "./report-fixture.mjs";

// The kept runs as the mod reads them (readKeptRun in mod/inputs.ts): one per folder, its returns as calls.
function keptRuns(files) {
  const byRun = new Map();
  for (const [path, value] of Object.entries(files)) {
    const [, runId, rest] = /reports\/runs\/([^/]+)\/(.+)$/.exec(path);
    const run = byRun.get(runId) ?? { calls: [] };
    if (rest === "ledger.json") run.ledger = value;
    else if (rest === "kept.json") Object.assign(run, { unit: value.unit ?? null, endedAt: value.endedAt, prUrl: value.prUrl });
    else run.calls.push({ input: value });
    byRun.set(runId, run);
  }
  return [...byRun.values()];
}

const RUNS = taskRuns({ ledger: null, kept: keptRuns(KEPT_FILES) });
const report = (overrides = {}) => renderReport({ runs: RUNS, spawns: [], changed: CHANGED.map(({ path }) => path), commits: [], ...overrides });

describe("report-leads-with-what-you-need", () => {
  // The question the finding left was answered at the sign-off, so How it ran keeps it: only the finding stays.
  test("NEEDS YOU holds the one review finding left open, with its gist and its file; the question it left was answered", () => {
    const html = report();
    const section = sectionOf(html, "NEEDS YOU");
    const items = section.match(/<li>/g) ?? [];

    assert.equal(items.length, 1, `one thing needs the human, got ${section}`);
    assert.ok(section.includes("Float sum of cent-rounded totals may drift"), "the finding's gist");
    assert.ok(section.includes("cart.py:9-10"), "where it is");
    assert.ok(!section.includes("Should order_total round its sum to cents?"), "the question the sign-off answered is not asked again");
    assert.ok(sectionOf(html, "DOUBTS RAISED").includes("Should order_total round its sum to cents?"), "How it ran keeps it");
  });

  test("NEEDS YOU names a comment pb held back after an auto pass, with its exact text and the line that posts it", () => {
    const heldComment = { url: "https://github.com/o/r/pull/7", text: "Merge after #6: it builds on that branch.", file: "/repo/.pairingbuddy/pr-comments/7.md", command: "gh pr comment https://github.com/o/r/pull/7 --body-file /repo/.pairingbuddy/pr-comments/7.md" };

    const section = sectionOf(renderReport({ ledger: { ...CODE_RUN, heldComment }, spawns: [] }), "NEEDS YOU");

    assert.ok(section.includes("Merge after #6: it builds on that branch."), section);
    assert.ok(section.includes(`<code>${heldComment.command}</code>`), section);
  });

  test("NEEDS YOU of a stopped run says where it stopped, why, and how to go on", () => {
    const stopped = { ...CODE_RUN, stage: { ...CODE_RUN.stage, name: "code-tdd", status: "active" }, stages: CODE_RUN.stages.slice(0, 2), stop: { code: "step-failed", reason: "step-failed: past its retries", seq: 9 } };
    const section = sectionOf(renderReport({ ledger: stopped, spawns: [] }), "NEEDS YOU");

    assert.ok(section.includes("It stopped at build test by test: a step kept failing."), `the stop in plain words, got ${section}`);
    assert.ok(section.includes("Re-run /pairingbuddy:code."), "how to go on");
  });

  test("NEEDS YOU of a stop that recorded why keeps the whole cause and every option", () => {
    const detail = `GREEN for t1 was refused 3 times. The last refusal: ${"x".repeat(500)} <end>`;
    const stop = { code: "step-failed", reason: "step-failed", seq: 9, why: "GREEN for t1 was refused 3 times", detail, options: ["Tell the session what to change.", "Or say it cannot be done."] };
    const stopped = { ...CODE_RUN, stage: { ...CODE_RUN.stage, name: "code-tdd", status: "active" }, stages: CODE_RUN.stages.slice(0, 2), stop };
    const section = sectionOf(renderReport({ ledger: stopped, spawns: [] }), "NEEDS YOU");

    assert.ok(section.includes("It stopped at build test by test: GREEN for t1 was refused 3 times."), `the short why, got ${section}`);
    assert.ok(section.includes(`${"x".repeat(500)} &lt;end&gt;`), "the whole cause, escaped");
    assert.ok(section.includes("<ol><li>Tell the session what to change.</li><li>Or say it cannot be done.</li></ol>"), "every option");
  });

  test("NEEDS YOU of a stop with a run's output shows that output as it was printed", () => {
    const stop = { code: "red-passes", reason: "red-passes", seq: 9, why: "t1 passed before any code", detail: "test t1 already passes. Its run: 1 test, 1 passed.", output: "ok t1 <a>\nℹ pass 1" };
    const stopped = { ...CODE_RUN, stage: { ...CODE_RUN.stage, name: "code-tdd", status: "active" }, stages: CODE_RUN.stages.slice(0, 2), stop };
    const section = sectionOf(renderReport({ ledger: stopped, spawns: [] }), "NEEDS YOU");

    assert.ok(section.includes("<pre>ok t1 &lt;a&gt;\nℹ pass 1</pre>"), `the raw output, got ${section}`);
  });

  test("NEEDS YOU of a run waiting on a question names the question, and the doubts it asks over", () => {
    const doubt = { step: "write test scenarios", ambiguity: "Does an empty order total 0.0?" };
    const waiting = { ...CODE_RUN, stage: { ...CODE_RUN.stage, name: "code-scenarios", status: "done" }, stages: CODE_RUN.stages.slice(0, 2), gates: { "G:type": CODE_RUN.gates["G:type"] }, needsHuman: { gate: "G:scenarios", reason: "open doubts", seq: 9, doubts: [doubt] } };
    const section = sectionOf(renderReport({ ledger: waiting, spawns: [] }), "NEEDS YOU");

    assert.ok(section.includes("Answer the question waiting for you: your OK on the scenarios."), `the question, got ${section}`);
    assert.ok(section.includes("Decide: Does an empty order total 0.0?"), "the doubt it asks over");
  });

  test("NEEDS YOU lists the doubts an auto pass set aside, as questions asked before the pull request", () => {
    const doubt = { step: "a reviewer", ambiguity: "Should drafts open outside auto?" };
    const deferred = { ...CODE_RUN, gates: { ...CODE_RUN.gates, "G:task-end": { source: "auto", deferred: [doubt] } } };
    const html = renderReport({ ledger: deferred, spawns: [] });
    const section = sectionOf(html, "NEEDS YOU");

    assert.ok(section.includes("Decide before the pull request: Should drafts open outside auto?"), `the set-aside question, got ${section}`);
    assert.ok(!html.includes("DOUBTS RAISED"), "it is not counted as answered");
  });

  test("NEEDS YOU leaves out a set-aside doubt the human answered since, and lists it as resolved", () => {
    const doubt = { step: "a reviewer", ambiguity: "Should drafts open outside auto?" };
    const deferred = { ...CODE_RUN, gates: { ...CODE_RUN.gates, "G:task-end": { source: "auto", deferred: [doubt] } } };
    // The unit as the mod reads it (unitOf in mod/inputs.ts): no open question, every asked one's text.
    const unit = { key: "feat/x 1", taskStages: [], asked: { count: 1, texts: [doubt.ambiguity] } };

    const html = renderReport({ ledger: deferred, spawns: [], unit });

    assert.ok(!sectionOf(html, "NEEDS YOU").includes(doubt.ambiguity), sectionOf(html, "NEEDS YOU"));
    assert.ok(sectionOf(html, "RESOLVED DURING THE TASK").includes(`${doubt.ambiguity} · you answered it`), html);
  });

  test("the resolved list names at most ten, folded, and counts the rest", () => {
    const doubts = Array.from({ length: 13 }, (_, i) => ({ step: "a reviewer", ambiguity: `Question ${i + 1}?` }));
    const deferred = { ...CODE_RUN, gates: { ...CODE_RUN.gates, "G:task-end": { source: "auto", deferred: doubts } } };
    const unit = { key: "feat/x 1", taskStages: [], asked: { count: 13, texts: doubts.map((doubt) => doubt.ambiguity) } };

    const resolved = sectionOf(renderReport({ ledger: deferred, spawns: [], unit }), "RESOLVED DURING THE TASK");

    assert.ok(resolved.includes("<details><summary>13 no longer need you</summary>"), resolved);
    assert.equal((resolved.match(/ · you answered it/g) ?? []).length, 10);
    assert.ok(resolved.includes("<li>and 3 more</li>"), resolved);
  });

  test("an earlier stall is resolved once the run went on after it", () => {
    const stalls = [{ action: "Run pb publish.", at: "2026-11-30T01:00:00.000Z", session: "s-1", seq: 3 }];
    const html = renderReport({ ledger: { ...CODE_RUN, seq: 9, stalls }, spawns: [] });

    assert.ok(!sectionOf(html, "NEEDS YOU").includes("Run pb publish."), sectionOf(html, "NEEDS YOU"));
    assert.ok(sectionOf(html, "RESOLVED DURING THE TASK").includes("The session stopped at: Run pb publish. · the run went on after it"), html);
  });

  test("NEEDS YOU names a config change waiting on the human's line, with the lines that apply and refuse it", () => {
    const apply = "!.pairingbuddy/bin/pb human config apply 4";
    const refuse = "!.pairingbuddy/bin/pb human config refuse 4";
    const going = { ...CODE_RUN, configWaits: [{ n: 4, change: "the lint_commands change in test-config.json", apply, refuse }] };

    const section = sectionOf(renderReport({ ledger: going, spawns: [] }), "NEEDS YOU");

    assert.ok(section.includes("the lint_commands change in test-config.json"), `the change, got ${section}`);
    assert.ok(section.includes(apply) && section.includes(refuse), "both lines");
  });

  test("NEEDS YOU asks for a check by hand of a test that never failed first", () => {
    const perTest = { ...CODE_RUN.tests.perTest, "empty-order-totals-zero": { red: { done: true, passed: true, exitCodes: [0] }, covered: { done: true, stage: "code-tdd", after: "order-total-sums-two-lines" } } };
    const covered = { ...CODE_RUN, tests: { perTest } };
    const section = sectionOf(renderReport({ ledger: covered, spawns: [] }), "NEEDS YOU");

    assert.ok(section.includes("Check by hand: the test empty order totals zero passed before any new code was written, so it never failed first."), `got ${section}`);
  });

  test("NEEDS YOU counts many tests that never failed first in one line, naming the first few", () => {
    const covered = { red: { done: true, passed: true, exitCodes: [0] }, covered: { done: true, stage: "code-tdd", after: "order-total-sums-two-lines" } };
    const ids = ["t-one", "t-two", "t-three", "t-four", "t-five", "t-six", "t-seven"];
    const perTest = { ...CODE_RUN.tests.perTest, ...Object.fromEntries(ids.map((id) => [id, covered])) };
    const section = sectionOf(renderReport({ ledger: { ...CODE_RUN, tests: { perTest } }, spawns: [] }), "NEEDS YOU");

    assert.ok(section.includes("Check by hand: 7 tests passed before any new code was written, so they never failed first: t one, t two, t three, t four, t five and 2 more."), `got ${section}`);
  });

  // A pass at once that pb proved can fail needs no check by hand: pb saw it fail with its code taken away.
  test("NEEDS YOU leaves out a test that passed at once once pb proved it fails without its code", () => {
    const proof = { files: ["src/orders.js"], ref: "b".repeat(40), what: "before the task", mutation: "before", exitCode: 1, excerpt: "1 failed" };
    const perTest = { ...CODE_RUN.tests.perTest, "empty-order-totals-zero": { red: { done: false, passed: false, exitCodes: [0] }, covered: { done: true, stage: "code-tdd", after: "order-total-sums-two-lines", proof } } };
    const section = sectionOf(renderReport({ ledger: { ...CODE_RUN, tests: { perTest } }, spawns: [] }), "NEEDS YOU");

    assert.ok(!section.includes("empty order totals zero"), `got ${section}`);
  });

  test("NEEDS YOU notes once a test that still passed without the branch's code: it covers behaviour that predates the branch", () => {
    const predates = "test empty-order-totals-zero passes at once and still passes without this branch's code: it covers behaviour that predates this branch";
    const perTest = { ...CODE_RUN.tests.perTest, "empty-order-totals-zero": { red: { done: false, passed: false, exitCodes: [0] }, covered: { done: true, stage: "code-tdd", after: null, predates } } };
    const section = sectionOf(renderReport({ ledger: { ...CODE_RUN, tests: { perTest } }, spawns: [] }), "NEEDS YOU");

    assert.ok(section.includes(`Look over: ${predates.replace("'", "&#39;")}.`), `got ${section}`);
  });

  test("NEEDS YOU names a test kept as a regression guard with no human to ask as a decision to look at", () => {
    const perTest = { ...CODE_RUN.tests.perTest, "empty-order-totals-zero": { red: { done: false, passed: false, exitCodes: [0] }, prePasses: 1, covered: { done: true, stage: "code-tdd", after: null, guard: "no-human" } } };
    const section = sectionOf(renderReport({ ledger: { ...CODE_RUN, tests: { perTest } }, spawns: [] }), "NEEDS YOU");

    assert.ok(section.includes("Decide: the test empty order totals zero passed before any code twice, so with no human to ask it was kept as a regression guard. Cut it, keep it, or say what it should check."), `got ${section}`);
  });

  test("NEEDS YOU names a test covered by existing tests, with them and the reason, as something to look over", () => {
    const existing = [{ test_file: "tests/orders.test.js", test_function: "totals an empty order" }];
    const perTest = { ...CODE_RUN.tests.perTest, "empty-order-totals-zero": { red: { done: false, passed: true, exitCodes: [0] }, covered: { done: true, stage: "code-tdd", after: null, guard: "existing", existing, reason: "the rebase adds no behaviour" } } };
    const section = sectionOf(renderReport({ ledger: { ...CODE_RUN, tests: { perTest } }, spawns: [] }), "NEEDS YOU");

    assert.ok(section.includes("Look over: nothing was written for the test empty order totals zero, because existing tests already cover it (totals an empty order in tests/orders.test.js): the rebase adds no behaviour. pb ran them and they pass."), `got ${section}`);
  });

  test("NEEDS YOU names a turn a session with no human ended while its next step was its own to take", () => {
    const stalls = [{ action: "Every stage and gate is done. Run pb publish.", at: "2026-11-30T01:00:00.000Z", session: "s-1" }];
    const section = sectionOf(renderReport({ ledger: { ...CODE_RUN, stalls }, spawns: [] }), "NEEDS YOU");

    assert.ok(section.includes("The session stopped with no human to answer while its next step was its own: Every stage and gate is done. Run pb publish. Tell it to go on, or say why it should not."), `got ${section}`);
  });

  test("a stall the views read as the wait is named once, as the stall, never as a question to answer", () => {
    const stalls = [{ action: "Every stage and gate is done. Run pb publish.", at: "2026-11-30T01:00:00.000Z", session: "s-1", seq: CODE_RUN.seq }];
    const section = sectionOf(renderReport({ ledger: withStall({ ...CODE_RUN, stalls }), spawns: [] }), "NEEDS YOU");

    assert.doesNotMatch(section, /Answer the question waiting for you/);
    assert.equal(section.split("Tell it to go on").length - 1, 1, `got ${section}`);
  });

  test("NEEDS YOU names a stall kept for the open unit when no run was open, beside the last run's own items", () => {
    const unitStall = { action: "A unit is open with no run. Run pb status --action.", at: "2026-11-30T02:00:00.000Z", session: "s-1", unit: "feat/x 1" };
    const section = sectionOf(renderReport({ ledger: CODE_RUN, spawns: [], unitStall }), "NEEDS YOU");

    assert.ok(section.includes("The session stopped with no human to answer while its next step was its own: A unit is open with no run. Run pb status --action. Tell it to go on, or say why it should not."), `got ${section}`);
  });

  test("NEEDS YOU names the open unit's probably-settled questions and where to close them at once", () => {
    const section = sectionOf(renderReport({ ledger: CODE_RUN, spawns: [], unit: { key: "feat/x 1", taskStages: [], questions: 13, likelySettled: 10 } }), "NEEDS YOU");

    assert.ok(section.includes("10 of your 13 questions are probably settled: the tasks that raised them ended with the full suite passing. Close them at once from /pb-questions."), `got ${section}`);
  });

  test("NEEDS YOU asks for a check by hand of a scenario the last coverage check still found untested", () => {
    const coverage = (round, gaps) => ({ input: { pb_key: `code-tdd.verify-test-coverage.-.r${round}.a1`, ambiguity: "", status: gaps.length ? "incomplete" : "complete", gaps } });
    const gap = { scenario_id: "s2", description: "an empty order has no test" };
    const section = (calls) => sectionOf(renderReport({ ledger: CODE_RUN, spawns: [], calls }), "NEEDS YOU");

    assert.ok(section([coverage(1, [gap])]).includes("Check by hand: a scenario has no test: an empty order has no test."), `got ${section([coverage(1, [gap])])}`);
    assert.ok(!section([coverage(1, [gap]), coverage(2, [])]).includes("has no test"), "a gap a later check found covered is not asked about");
  });

  const EARLY_GATES = { "G:type": CODE_RUN.gates["G:type"], "G:scenarios": CODE_RUN.gates["G:scenarios"] };

  test("NEEDS YOU of a run still going says nothing needs the human yet", () => {
    const running = { ...CODE_RUN, stage: { ...CODE_RUN.stage, status: "active" }, gates: EARLY_GATES };
    const section = sectionOf(renderReport({ ledger: running, spawns: [] }), "NEEDS YOU");

    assert.ok(section.includes("<p>Nothing needs you right now: the run is still going.</p>"), `got ${section}`);
  });

  test("NEEDS YOU of a finished run not signed off yet asks for the sign-off", () => {
    const unsigned = { ...CODE_RUN, gates: EARLY_GATES };
    const section = sectionOf(renderReport({ ledger: unsigned, spawns: [] }), "NEEDS YOU");

    assert.ok(section.includes("Review the result and give your sign-off."), `got ${section}`);
  });

  test("DONE says in plain words which files changed and which tests were added and pass; the pull request is STATUS's alone", () => {
    const section = sectionOf(report(), "DONE");

    assert.ok(section.includes("Changed 2 files: cart.py, tests/test_cart.py"), `got ${section}`);
    assert.ok(section.includes("Added 1 test, passing: order total sums two lines"), "the test added");
    assert.ok(!section.includes("pull/7") && !section.includes("pull request"), `the pull request is not said twice, got ${section}`);
    assert.equal(report().split('href="https://github.com/example/repo/pull/7"').length, 2, "the page links the pull request once");
  });

  test("CHANGES is left out when nothing material changed", () => {
    assert.throws(() => sectionOf(report(), "CHANGES"), /no CHANGES section/);
  });

  // The task-type review's fix is the classifier asked again; only a new type changes the plan, a new confidence does not.
  const classified = (task_type, confidence) => ({ ambiguity: "", task_type, confidence, rationale: "Adds a function." });
  const intake = (role, item, round, input) => ({ input: { pb_key: `intake.${role}.${item}.r${round}.a1`, ...input } });
  const reclassified = (again) => [
    intake("classify-task", "-", 1, classified("new_feature", "certain")),
    intake("lens", "classification", 1, { ambiguity: null, findings: [{ rule: "", severity: "low", kind: "drift", title: "Certain rests on an unread line_total", claim: "x.", where: "", focus: undefined }] }),
    intake("fix", "g1", 2, again),
    intake("course-checker", "g1", 2, { finding_id: "classification-1", verdict: "better", mistake: "none", what_went_wrong: "" }),
  ];
  const withCodeCalls = (calls, taskType = "new_feature") => report({ runs: [{ ...RUNS[0], ledger: { ...RUNS[0].ledger, taskType }, calls: [...calls, ...RUNS[0].calls] }, RUNS[1]] });

  test("CHANGES names a new task type the review led to", () => {
    const section = sectionOf(withCodeCalls(reclassified(classified("bug_fix", "certain")), "bug_fix"), "CHANGES");

    assert.ok(section.includes("The task type changed after a review: now bug fix, was new feature."), `got ${section}`);
  });

  test("CHANGES says the config step re-routed a task that was no config change", () => {
    const configured = [intake("classify-task", "-", 1, classified("config_change", "likely"))];
    const stages = [{ name: "intake", status: "done", attempt: 1 }, { name: "code-config", status: "done", attempt: 1, retypedTo: "new_feature" }];
    const html = report({ runs: [{ ...RUNS[0], ledger: { ...RUNS[0].ledger, taskType: "new_feature", stages }, calls: [...configured, ...RUNS[0].calls] }, RUNS[1]] });

    const section = sectionOf(html, "CHANGES");

    assert.ok(section.includes("The config step found this is no config change, so it was built as a new feature."), `got ${section}`);
    assert.ok(!section.includes("after a review"), `got ${section}`);
  });

  test("CHANGES leaves out a new confidence in the same task type", () => {
    assert.throws(() => sectionOf(withCodeCalls(reclassified(classified("new_feature", "likely"))), "CHANGES"), /no CHANGES/);
  });

  test("CHANGES names the tests added for a scenario the coverage check found untested", () => {
    const coverage = (round, gaps) => ({ input: { pb_key: `code-tdd.verify-test-coverage.-.r${round}.a1`, ambiguity: "", status: gaps.length ? "incomplete" : "complete", gaps } });
    const section = sectionOf(withCodeCalls([coverage(1, [{ scenario_id: "s2", description: "an empty order has no test" }]), coverage(2, [])]), "CHANGES");

    assert.ok(section.includes("Tests were added because a scenario had none: an empty order has no test."), `got ${section}`);
  });

  // A review that found a real problem and had it fixed changed the work; the pull request's wording fixed is no change of plan.
  test("CHANGES names each fix a review forced on the work, and not the pull request's wording", () => {
    const net = (role, item, round, input) => ({ input: { pb_key: `code-safety-net.${role}.${item}.r${round}.a1`, ...input } });
    const fixing = [
      net("lens", "code", 1, { ambiguity: null, findings: [{ rule: "", severity: "low", kind: "drift", title: "Empty order returns int 0", claim: "x.", where: "cart.py:3" }] }),
      net("fix", "g1", 2, { ambiguity: "", commit_subject: "fix: float for empty", no_change_reason: "", files_changed: ["cart.py"] }),
      net("course-checker", "g1", 2, { finding_id: "code-1", verdict: "better", mistake: "none", what_went_wrong: "" }),
    ];
    const pr = (role, item, round, input) => ({ input: { pb_key: `pr-draft.${role}.${item}.r${round}.a1`, ...input } });
    const wording = [
      pr("lens", "claims", 1, { ambiguity: null, findings: [{ rule: "", severity: "low", kind: "drift", title: "Changes section restates the diff", claim: "x.", where: "pr-body.md:9" }] }),
      pr("fix", "g1", 2, { ambiguity: "" }),
      pr("course-checker", "g1", 2, { finding_id: "claims-1", verdict: "better", mistake: "none", what_went_wrong: "" }),
    ];
    const html = report({ runs: [{ ...RUNS[0], calls: fixing }, { ...RUNS[1], calls: wording }] });
    const section = sectionOf(html, "CHANGES");

    assert.ok(section.includes("The safety-net review had this fixed: Empty order returns int 0 · cart.py:3"), `got ${section}`);
    assert.ok(!section.includes("restates the diff"), "the pull request's wording is not a change of plan");
  });

  test("the header holds the goal and STATUS, which reads as the pane's and links the pull request, and nothing of how it ran", () => {
    const header = headerOf(report());
    const status = sectionOf(header, "STATUS");

    assert.ok(sectionOf(header, "GOAL").includes("Add order_total(lines) to cart.py"), "the goal");
    assert.equal(textOf(status), "STATUS ✓ DONE · PR #7 opened", "where it is, in the pane's words");
    assert.ok(status.includes('<a href="https://github.com/example/repo/pull/7">PR #7</a>'), `the pull request is linked, got ${status}`);
    assert.ok(!header.includes("new feature"), "the task type is for how it ran");
  });

  test("the header of a run waiting on a question says it is waiting on you", () => {
    const waiting = { ...CODE_RUN, stage: { ...CODE_RUN.stage, status: "active" }, needsHuman: { gate: "G:task-end", reason: "auto mode is off", seq: 9 } };

    assert.equal(textOf(sectionOf(headerOf(renderReport({ ledger: waiting, spawns: [] })), "STATUS")), "STATUS ▲ NEEDS YOU · your sign-off at the end");
  });

  test("How it ran holds the rest, closed, at the bottom", () => {
    const scenarios = [{ description: "the cart total", tests: ["sums the items"] }];
    const html = report({ runs: [{ ...RUNS[0], scenarios }, ...RUNS.slice(1)], commits: [{ sha: "a".repeat(40), subject: "feat: total the cart" }] });
    const details = /<details>\s*<summary>HOW IT RAN<\/summary>([\s\S]*)<\/details>/.exec(html)?.[1];

    assert.ok(details, "a closed How it ran section");
    for (const title of ["AT A GLANCE", "STEPS", "SCENARIOS", "TESTS", "BUILT", "REVIEW", "COMMITS"]) assert.doesNotThrow(() => sectionOf(details, title), `How it ran holds ${title}`);
    assert.ok(details.includes("new feature"), "the task type is told there");
    assert.ok(html.indexOf("<h2>DONE</h2>") < html.indexOf("<details>"), "after the sections for the human");
    assert.ok(!html.includes("WHAT YOU CAN DO") && !html.includes("OPEN DOUBTS"), "what the human must do is NEEDS YOU's alone");
  });

  // The publish question waited four hours on the human: that is no working time, and How it ran says it apart.
  test("How it ran leaves the time spent waiting on you out of Spent and tells it apart", () => {
    const publish = RUNS[1];
    const waited = { ...publish, ledger: { ...publish.ledger, gates: { "G:publish": { ...publish.ledger.gates["G:publish"], askedAt: "2026-11-16T15:42:30.000Z", answeredAt: "2026-11-16T19:43:50.000Z" } } } };
    const html = report({ runs: [RUNS[0], waited] });

    assert.ok(spentOf(html).includes(" · 24:42 · "), `its runs' own 4:26:02 less the 4:01:20 wait, got ${spentOf(html)}`);
    assert.match(sectionOf(html, "AT A GLANCE"), /<strong>Waited<\/strong> 4h 1m waiting for you/);
  });

  // Watched run: Claude Code's "Run a dynamic workflow?" prompt for the pull request step stood six hours with nobody there.
  test("a permission prompt's wait is left out of Spent and told apart in Waited, like a question's", () => {
    const publish = RUNS[1];
    const waited = { ...publish, ledger: { ...publish.ledger, permissionWaits: [{ askedAt: "2026-11-16T15:42:30.000Z", seq: 3, tool: "Workflow", answeredAt: "2026-11-16T19:43:50.000Z" }] } };
    const html = report({ runs: [RUNS[0], waited] });

    assert.ok(spentOf(html).includes(" · 24:42 · "), `its runs' own 4:26:02 less the 4:01:20 wait, got ${spentOf(html)}`);
    assert.match(sectionOf(html, "AT A GLANCE"), /<strong>Waited<\/strong> 4h 1m waiting for you/);
  });

  test("while Claude Code's permission prompt stands, STATUS and NEEDS YOU say the human is needed and what for", () => {
    const asking = { ...CODE_RUN, stage: { ...CODE_RUN.stage, name: "code-tdd", status: "active" }, stages: CODE_RUN.stages.slice(0, 2), gates: {}, needsHuman: null, permissionWaits: [{ askedAt: "2026-11-16T10:03:00.000Z", seq: 9, tool: "Workflow" }] };
    const html = renderReport({ ledger: asking, spawns: [] });

    assert.ok(headerOf(html).includes("▲ NEEDS YOU</strong> · Claude Code is asking your permission to start the next step"), `got ${headerOf(html)}`);
    assert.ok(sectionOf(html, "NEEDS YOU").includes("<li>Claude Code is asking your permission to start the next step: answer its prompt in the session.</li>"), `got ${sectionOf(html, "NEEDS YOU")}`);
  });

  test("How it ran says nothing of waiting when no wait was recorded", () => {
    assert.doesNotMatch(sectionOf(report(), "AT A GLANCE"), /Waited/);
  });

  test("each test card wears its test's state: a passing test green, the test a run stopped on red, and its results in their colour", async () => {
    const [passing] = cardsOf(report());
    assert.match(passing, /^ class="is-done">/, `got ${passing.slice(0, 60)}`);
    assert.match(passing, /<td class="is-done">passed[^<]*<\/td>/, "a GREEN that passed is green");
    assert.match(passing, /<td class="is-done">failed, as it should[^<]*<\/td>/, "a RED that failed as it should is green too");

    const stopped = cardsOf(renderReport(await recordedReportInput("probe-2", { outcome: "stopped" })));
    assert.match(stopped[1], /^ class="looped is-failed">/, "the test the run stopped on is red");
    assert.match(stopped[0], /^ class="is-running">/, "a test with tries and no result yet is under way");
  });
});

