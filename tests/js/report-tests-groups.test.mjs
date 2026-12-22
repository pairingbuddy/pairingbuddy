// The report's test part read as a wall of text: a SCENARIOS list, then a card with a full tries table per test. It now
// reads as the task page does (the same renderer, shared-node/task-tests.mjs): scenarios as groups, each test case a row with
// its state and a short why, the tries folded away. Synthetic fixtures only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderReport } from "../../shared-node/report.mjs";
import { scenarioTree } from "../../shared-node/standing-scenarios.mjs";
import { testGroupsHtml, taskTests } from "../../shared-node/task-tests.mjs";
import { cardsOf, sectionOf } from "./report-fixture.mjs";

const SCENARIOS = [
  { scenario_id: "totals", description: "An order sums its lines", test_cases: [{ test_case_id: "two", description: "Two lines total 15" }, { test_case_id: "none", description: "No lines total 0" }] },
  { scenario_id: "discount", description: "A discount lowers the total", test_cases: [{ test_case_id: "ten", description: "10% off 100 is 90" }] },
];
const ROWS = [
  { test_id: "sums-two", test_case_id: "two", scenario_id: "totals" },
  { test_id: "sums-none", test_case_id: "none", scenario_id: "totals" },
  { test_id: "ten-off", test_case_id: "ten", scenario_id: "discount" },
];
const red = { stage: "code-tdd", attempt: 1, done: true, passed: true, exitCodes: [1] };
const green = { stage: "code-tdd", attempt: 1, done: true, passed: true, exitCodes: [0] };
const spawn = (phase, role, item) => ({ kind: "workflow_agent", name: `pb1 code-tdd ${phase} ${role} ${item} r1`, seconds: 10 });
const runner = (phase, item) => ({ kind: "workflow_agent", name: `pb1 code-tdd ${phase} runner ${item} r1`, seconds: 2 });
const LEDGER = {
  task: "Add order totals",
  stage: { name: "code-safety-net", status: "active" },
  stages: [{ name: "code-tdd", status: "done" }],
  tests: { perTest: { "sums-two": { red, green }, "sums-none": { red: { ...red, done: false, passed: false, exitCodes: [0] }, covered: { done: true } }, "ten-off": { red, green } } },
};
const SPAWNS = [spawn("RED", "implement-tests", "sums-two"), runner("RED", "sums-two"), spawn("GREEN", "implement-code", "sums-two"), runner("GREEN", "sums-two"), spawn("RED", "implement-tests", "sums-none"), runner("RED", "sums-none")];
const scenarioRows = SCENARIOS.map((s) => ({ description: s.description, tests: s.test_cases.map((c) => c.description) }));
const report = (over = {}) => renderReport({ ledger: LEDGER, spawns: SPAWNS, tests: ["sums-two", "sums-none", "ten-off"], testsComplete: true, scenarios: scenarioRows, scenarioTree: scenarioTree(SCENARIOS), testRows: ROWS, ...over });

test("the tests read as scenario groups with a row per test case, the scenarios list folded into them", () => {
  const html = report();
  const tests = sectionOf(html, "TESTS");

  assert.ok(!/<h2>SCENARIOS<\/h2>/.test(html), "no separate SCENARIOS list: the groups are the scenarios");
  assert.match(tests, /<summary><h3>An order sums its lines<\/h3>/);
  assert.match(tests, /<summary><h3>A discount lowers the total<\/h3>/);
  assert.equal(cardsOf(html).length, 3, "a row per test");
  assert.ok(tests.includes("✓ 3 of 3 pass (1 needed no new code)"), "the pane's own count sentence leads");
});

test("each row has its state pill and short why, and its tries fold away", () => {
  const tests = sectionOf(report(), "TESTS");

  assert.ok(tests.includes('<span class="pill is-done">✓ needed no new code</span>'));
  assert.ok(tests.includes("it passed before any new code, so no new code was needed"));
  assert.match(tests, /<details class="tries">\s*<summary>tries<\/summary>\s*<table>/, "the tries table is folded");
  assert.ok(!/covered/.test(tests), `no word covered, got ${tests}`);
});

test("the report and the task page draw the same rows from the same renderer", () => {
  const model = taskTests({ tree: scenarioTree(SCENARIOS), rows: ROWS, tests: LEDGER.tests, order: ["sums-two", "sums-none", "ten-off"] });
  const page = testGroupsHtml(model);
  const head = (html) => [...html.matchAll(/<div class="tt-head">[^\n]*<\/div>/g)].map(([line]) => line);

  assert.deepEqual(head(sectionOf(report(), "TESTS")), head(page));
});

// The report's count and each scenario's say the same thing in the pane's words, never "n of m finished".
test("the report's count and each scenario's count are the pane's sentence", () => {
  const tests = sectionOf(report(), "TESTS");
  const counts = [...tests.matchAll(/<span class="tt-count">([^<]*)<\/span>/g)].map(([, text]) => text);

  assert.deepEqual(counts, ["✓ 2 of 2 pass (1 needed no new code)", "✓ 1 of 1 pass"]);
  assert.ok(!tests.includes("finished"));
});

test("a RED that passed before any new code reads already passed in its tries, not covered", () => {
  const tests = sectionOf(report(), "TESTS");
  assert.ok(tests.includes("already passed before any new code"), `got ${tests}`);
});
