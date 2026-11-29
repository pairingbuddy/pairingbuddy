// Task 114: each human gate shows what the person is deciding, in the band, pane and report.
import { registerHooks } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";

// The pane's rows come from mod/view.ts. Node cannot load it as is (its extensionless './pane' import is a tsx module), so the
// test stands a stub in for './pane', which the view reads only for its marks, and loads the real buildView.
const LOOKS = "const look = { mark: '', head: '', bandHead: '', sep: ' · ', headProps: {}, whatProps: {} }; export const STATUS_LOOKS = new Proxy({}, { get: () => look })";
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "./pane") return { url: `data:text/javascript,export const QUESTION_COLOUR = 0;${encodeURIComponent(LOOKS)}`, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

const QUESTION = "Is the sort order change a bug fix or a new feature";

// A live code run waiting at G:type, with the question pb asked kept in needsHuman.
const waitingAtType = (question = QUESTION) => ({
  kind: "code",
  runId: "code-run",
  task: "Change the sort order.",
  stage: { name: "intake", status: "done", attempt: 1, startedAt: "2026-11-16T10:00:00.000Z" },
  stages: [],
  gates: {},
  tests: {},
  commits: [],
  spend: { agents: 1, tokens: 1, tokensKnown: true },
  stop: null,
  needsHuman: { gate: "G:type", askedAt: "2026-11-16T10:01:00.000Z", question: { question, header: "Task type", options: [], multiSelect: false } },
  fixes: { rollbacks: [] },
});

test("g-type-shows-question-text", async () => {
  const ledger = waitingAtType();
  const now = Date.parse("2026-11-16T10:02:00.000Z");
  const { buildView } = await import("../../mod/view.ts");
  const { renderReport } = await import("../../shared-node/report.mjs");

  const view = buildView({ ledger, spawns: [], tests: [], now });
  const band = view.band.map((segment) => segment.text).join(" ");
  const pane = `${view.rows.now} ${view.status.what}`;
  const report = renderReport({ runs: [{ ledger, endedAt: null }], spawns: [], commits: [], changed: [] });

  assert.ok(band.includes(QUESTION), `the band shows the question text at G:type, got: ${band}`);
  assert.ok(pane.includes(QUESTION), `the pane shows the question text at G:type, got: ${pane}`);
  assert.ok(report.includes(QUESTION), "the live report shows the question text at G:type");
});

test("g-type-long-question-bounded", async () => {
  const long = `${QUESTION} ${"and does the change touch the stored order as well as the shown order ".repeat(8)}`.trim();
  const ledger = waitingAtType(long);
  const now = Date.parse("2026-11-16T10:02:00.000Z");
  const { buildView } = await import("../../mod/view.ts");
  const { renderReport } = await import("../../shared-node/report.mjs");

  const view = buildView({ ledger, spawns: [], tests: [], now });
  const band = view.band.map((segment) => segment.text).join(" ");
  const pane = `${view.rows.now} ${view.status.what}`;
  const report = renderReport({ runs: [{ ledger, endedAt: null }], spawns: [], commits: [], changed: [] });

  assert.ok(!band.includes(long), `the band cuts a long question, got ${band.length} characters`);
  assert.ok(!pane.includes(long), `the pane cuts a long question, got ${pane.length} characters`);
  assert.ok(band.includes(QUESTION) && band.includes("…"), `the band keeps the start of the question and ends the cut with an ellipsis, got: ${band}`);
  assert.ok(pane.includes(QUESTION) && pane.includes("…"), `the pane keeps the start of the question and ends the cut with an ellipsis, got: ${pane}`);
  assert.ok(report.includes(long), "the report page holds the full question text");
});

test("g-publish-shows-pr-title", async () => {
  const title = "Sort the list by name first";
  const ledger = {
    ...waitingAtType(),
    kind: "publish",
    runId: "publish-run",
    stage: { name: "pr-draft", status: "done", attempt: 1, startedAt: "2026-11-16T10:00:00.000Z" },
    needsHuman: { gate: "G:publish", askedAt: "2026-11-16T10:01:00.000Z" },
  };
  const codeRun = { runId: "code-run", task: "Change the sort order.", taskEndPassed: true, testsPassing: 3 };
  const calls = [{ input: { pb_key: "pr-draft.draft.r1.a1", title } }];
  const now = Date.parse("2026-11-16T10:02:00.000Z");
  const { buildView } = await import("../../mod/view.ts");

  const { renderReport } = await import("../../shared-node/report.mjs");

  const view = buildView({ ledger, spawns: [], tests: [], now, codeRun, calls });
  const band = view.band.map((segment) => segment.text).join(" ");
  const report = renderReport({ runs: [{ ledger, endedAt: null }], spawns: [], commits: [], changed: [] });

  assert.ok(view.end.pr.includes(title), `the PR row shows the draft title at G:publish, got: ${view.end.pr}`);
  assert.ok(band.includes("your OK to publish"), `the band shows what is decided at G:publish, got: ${band}`);
  assert.ok(report.includes("your OK to publish"), "the live report shows what is decided at G:publish");
});

test("g-task-end-shows-built-and-left-as-is", async () => {
  const startedAt = "2026-11-16T10:00:30.000Z";
  const ledger = {
    ...waitingAtType(),
    stage: { name: "code-safety-net", status: "done", attempt: 1, startedAt },
    stages: [{ name: "code-safety-net", status: "done", attempt: 1, startedAt }],
    tests: { perTest: { "order-total-sums-lines": { green: { passed: true } } } },
    needsHuman: { gate: "G:task-end", askedAt: "2026-11-16T10:01:00.000Z" },
  };
  const finding = { rule: "", severity: "low", kind: "drift", title: "Name says total, sums subtotals", claim: "order_total sums subtotals. The name suggests tax is in.", where: "cart.py:3" };
  const calls = [
    { at: "2026-11-16T10:00:50.000Z", input: { pb_key: "code-safety-net.lens.code.r1.a1", findings: [finding] } },
    { at: "2026-11-16T10:00:55.000Z", input: { pb_key: "code-safety-net.lens.corpus-misalignment.r1.a1", findings: [] } },
  ];
  const now = Date.parse("2026-11-16T10:02:00.000Z");
  const { buildView } = await import("../../mod/view.ts");
  const { codeRunOf } = await import("../../shared-node/end-state.mjs");
  const codeRun = codeRunOf(ledger);

  const { renderReport } = await import("../../shared-node/report.mjs");

  const view = buildView({ ledger, spawns: [], tests: [], now, codeRun, calls, changed: ["cart.py", "tests/test_cart.py"] });
  const band = view.band.map((segment) => segment.text).join(" ");
  const report = renderReport({ runs: [{ ledger, endedAt: null }], spawns: [], commits: [], changed: ["cart.py", "tests/test_cart.py"] });

  assert.equal(codeRun.taskEndPassed, false, "the task-end gate is still waiting, so nothing is signed off yet");
  assert.equal(view.end.done, "cart.py, tests/test_cart.py · 1 test passing", `the BUILT row is filled at G:task-end, got: ${view.end.done}`);
  const left = (view.endRound?.findings ?? []).filter((one) => one.word === "left as is");
  assert.deepEqual(left.map((one) => one.title), [finding.title], "the left-as-is finding is listed in the review before the sign-off");
  assert.ok(band.includes("your sign-off at the end"), `the band shows what is decided at G:task-end, got: ${band}`);
  assert.ok(report.includes("your sign-off at the end"), "the live report shows what is decided at G:task-end");
});
