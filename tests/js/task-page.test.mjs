// The task page /pb-task writes: a single-task run had nothing to show how it goes about the task (its scenarios, the test
// cases it proposes and builds). The page is in the plan page's look, leads with what is worked on now, and links back to
// the plan when the task is one of a plan's. Synthetic fixtures only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderTaskPage } from "../../shared-node/task-page.mjs";
import { renderPlanPage } from "../../shared-node/plan-page.mjs";
import { parsePlan } from "../../shared-node/plan.mjs";
import { PAGE_CSS } from "../../shared-node/page-design.mjs";
import { scenarioTree } from "../../shared-node/standing-scenarios.mjs";

const SCENARIOS = [{ scenario_id: "totals", description: "An order sums its lines", test_cases: [{ test_case_id: "two", description: "Two lines total 15" }, { test_case_id: "none", description: "No lines total 0" }] }];
const ROWS = [{ test_id: "sums-two", test_case_id: "two", scenario_id: "totals" }, { test_id: "sums-none", test_case_id: "none", scenario_id: "totals" }];
const ledger = (over = {}) => ({ task: "Add order totals\n\nMore context.", stage: { name: "code-tdd", status: "active" }, tests: { perTest: { "sums-two": { red: { done: true, passed: true } } } }, ...over });
const spawns = [{ kind: "workflow_agent", name: "pb1 code-tdd GREEN implement-code sums-two r1" }];

test("the page shows the goal, the count sentence, what is worked on now, then each scenario with its test cases", () => {
  const html = renderTaskPage({ ledger: ledger(), spawns, tree: scenarioTree(SCENARIOS), rows: ROWS, tests: ["sums-two", "sums-none"] });

  assert.ok(html.includes(PAGE_CSS), "the one look of every page");
  assert.match(html, /<title>Task<\/title>/);
  assert.ok(html.includes("<h1>Add order totals</h1>"), "the goal, as the pane's GOAL reads it");
  assert.ok(html.includes("0 of 2 done · 2 to go"), "the pane's own count sentence");
  assert.ok(html.indexOf('class="box now') < html.indexOf('class="tt"'), "what is worked on now comes first");
  assert.match(html, /GREEN<\/span> <a href="#now">Two lines total 15<\/a>/);
  assert.ok(html.includes("<h3>An order sums its lines</h3>") && html.includes("No lines total 0"));
});

// The header said one count and the bar another ("2 of 5 test cases done"): the bar now fills done plus already passed, out
// of the same total, and says the header's own sentence.
test("the bar fills done and already passed out of the total, and its label is the header's sentence", () => {
  const perTest = { "sums-two": { red: { done: true, passed: true }, green: { done: true, passed: true } }, "sums-none": { covered: { done: true } } };
  const three = [...ROWS, { test_id: "sums-more", test_case_id: "more", scenario_id: "totals" }];
  const tree = scenarioTree([{ ...SCENARIOS[0], test_cases: [...SCENARIOS[0].test_cases, { test_case_id: "more", description: "Three lines" }] }]);
  const html = renderTaskPage({ ledger: ledger({ tests: { perTest } }), spawns: [], tree, rows: three, tests: three.map((r) => r.test_id) });
  const sentence = "1 of 3 done · 1 already passed · 1 to go";

  assert.match(html, new RegExp(`aria-valuemax="3" aria-valuenow="2" aria-label="${sentence}"`));
  assert.ok(html.includes(`<span>${sentence}</span>`), "the bar's label is the sentence");
  assert.equal(html.split(sentence).length - 1, 3, "the header's bar (label and aria) and the scenario box say the same sentence, nothing else counts");
  assert.ok(!/test cases done|finished/.test(html), "no second wording of the count");
});

test("before any test is listed the page shows the step the run is on", () => {
  const html = renderTaskPage({ ledger: ledger({ stage: { name: "code-scenarios", status: "active" }, tests: {} }), spawns: [], tree: undefined, rows: [], tests: [] });
  assert.match(html, /<strong>Now<\/strong> write test scenarios/);
  assert.ok(html.includes("No scenarios yet"), "says plainly there are none yet");
});

test("inside a plan task the page links back to the plan page", () => {
  const html = renderTaskPage({ ledger: ledger(), spawns, tree: scenarioTree(SCENARIOS), rows: ROWS, tests: [], planHref: "2026-01-01-000000-plan.html", planTask: "Task 2: Totals" });
  assert.ok(html.includes('<a href="2026-01-01-000000-plan.html">← the whole plan</a>'));
  assert.ok(html.includes("Task 2: Totals"));
});

test("the plan page links the task being built to its task page, so a plan run drills into its current task", () => {
  const plan = parsePlan(["# Shop", "", "## Tasks", "", "### T1: Cart", "", "- [x] Task 1: Add an item", "- [ ] Task 2: Totals", ""].join("\n"));
  const html = renderPlanPage({ plan, building: "Task 2: Totals", taskPage: "2026-01-01-000000-task.html" });
  assert.match(html, /id="now"[^]*?<a href="2026-01-01-000000-task.html">its tests<\/a>/);
  assert.ok(!renderPlanPage({ plan, building: "Task 2: Totals" }).includes("its tests"), "no task page, no link");
});
