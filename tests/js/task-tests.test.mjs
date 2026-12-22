// The task's tests as scenarios and test cases, each with its state and a short plain why: the one model and renderer the
// task page (/pb-task) and the report's TESTS section both read, so the two cannot drift apart. Synthetic fixtures only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { scenarioTree } from "../../shared-node/standing-scenarios.mjs";
import { STATES, taskTests, testGroupsHtml, nowHtml } from "../../shared-node/task-tests.mjs";
import { testCounts } from "../../shared-node/now-building.mjs";
import { testListOf } from "../../shared-node/test-list.mjs";

const SCENARIOS = [
  { scenario_id: "totals", description: "An order sums its lines", test_cases: [
    { test_case_id: "two", description: "Two lines of 10 and 5 total 15" },
    { test_case_id: "none", description: "No lines total 0" },
    { test_case_id: "tax", description: "Tax is added once" },
  ] },
  { scenario_id: "discount", description: "A discount lowers the total", test_cases: [
    { test_case_id: "ten", description: "10% off 100 is 90" },
    { test_case_id: "zero", description: "0% off leaves the price" },
    { test_case_id: "later", description: "A case with no test sketched yet" },
  ] },
];
const row = (test_id, test_case_id, scenario_id) => ({ test_id, test_case_id, scenario_id, runner_id: "node", test_file: "t.test.mjs", test_function: test_id });
const ROWS = [row("sums-two", "two", "totals"), row("sums-none", "none", "totals"), row("adds-tax", "tax", "totals"), row("ten-off", "ten", "discount"), row("zero-off", "zero", "discount")];
const red = { done: true, passed: true, exitCodes: [1] };
const green = { done: true, passed: true, exitCodes: [0] };
const PER_TEST = {
  "sums-two": { red, green },
  "sums-none": { red: { done: false, passed: false }, covered: { done: true } },
  "adds-tax": { red },
  "ten-off": {},
};
const TESTS = { perTest: PER_TEST, cut: [{ id: "zero-off", reason: "the discount rule already checks it", by: "human" }] };
const tree = scenarioTree(SCENARIOS);

const stateOf = (model, text) => model.groups.flatMap((group) => group.rows).find((r) => r.text === text);

test("scenarioTree keeps the ids that tie a test case to its tests, and drops a malformed list whole", () => {
  assert.deepEqual(tree[0], { id: "totals", description: "An order sums its lines", cases: [{ id: "two", description: "Two lines of 10 and 5 total 15" }, { id: "none", description: "No lines total 0" }, { id: "tax", description: "Tax is added once" }] });
  assert.equal(scenarioTree([{ scenario_id: "x", description: "ok", test_cases: [{ description: "no id" }] }]), undefined);
  assert.equal(scenarioTree(undefined), undefined);
});

test("each test case reads in its scenario, with its state and a short plain why", () => {
  const model = taskTests({ tree, rows: ROWS, tests: TESTS, current: { item: "adds-tax", phase: "GREEN" } });

  assert.deepEqual(model.groups.map((group) => group.description), ["An order sums its lines", "A discount lowers the total"]);
  assert.deepEqual(
    model.groups.flatMap((group) => group.rows.map((r) => [r.text, r.state])),
    [
      ["Two lines of 10 and 5 total 15", "done"],
      ["No lines total 0", "already"],
      ["Tax is added once", "green"],
      ["10% off 100 is 90", "proposed"],
      ["0% off leaves the price", "cut"],
      ["A case with no test sketched yet", "proposed"],
    ],
  );
  assert.equal(stateOf(model, "No lines total 0").why, "it passed before any new code, so no new code was needed");
  assert.equal(stateOf(model, "0% off leaves the price").why, "cut by you: the discount rule already checks it");
  assert.equal(stateOf(model, "Tax is added once").why, "writing the code that makes it pass");
  assert.equal(stateOf(model, "Two lines of 10 and 5 total 15").why, "it failed first, then passed with the new code");
});

test("every state a test case can be in has plain words, and none says covered", () => {
  for (const key of ["proposed", "writing", "red", "green", "refactor", "done", "already", "cut", "stopped"]) {
    assert.ok(STATES[key]?.words, `${key} has words`);
    assert.doesNotMatch(STATES[key].words, /covered/);
  }
  const at = (phase, record = {}) => taskTests({ tree, rows: ROWS, tests: { perTest: { "ten-off": record } }, current: { item: "ten-off", phase } });
  assert.equal(stateOf(at("RED"), "10% off 100 is 90").state, "writing");
  assert.equal(stateOf(at("REFACTOR", { red, green }), "10% off 100 is 90").state, "refactor");
  assert.equal(stateOf(taskTests({ tree, rows: ROWS, tests: { perTest: { "ten-off": { red } } } }), "10% off 100 is 90").state, "red", "a RED that failed as it should, waiting for its code");
  const stopped = taskTests({ tree, rows: ROWS, tests: { perTest: {} }, current: { item: "ten-off", phase: "RED" }, halted: { why: "the test passed before any code" } });
  assert.deepEqual([stateOf(stopped, "10% off 100 is 90").state, stateOf(stopped, "10% off 100 is 90").why], ["stopped", "the test passed before any code"]);
});

test("what is being worked on now leads, with its scenario", () => {
  const model = taskTests({ tree, rows: ROWS, tests: TESTS, current: { item: "adds-tax", phase: "GREEN" } });

  assert.deepEqual({ text: model.now.text, state: model.now.state, scenario: model.now.scenario }, { text: "Tax is added once", state: "green", scenario: "An order sums its lines" });
  assert.equal(taskTests({ tree, rows: ROWS, tests: TESTS }).now, null, "nothing current, nothing leads");
});

test("a renamed or split test says so, and a split test is one row per new test", () => {
  const renamed = { "sums-two": [{ test_function: "sums_two_lines" }], "ten-off": [{ test_function: "ten_off_hundred" }, { test_function: "ten_off_ninety_nine" }] };
  const model = taskTests({ tree, rows: ROWS, tests: { perTest: { ...PER_TEST, "ten-off-2": { red, green } }, renamed } });
  const discount = model.groups[1].rows.filter((r) => r.caseId === "ten");

  assert.equal(stateOf(model, "Two lines of 10 and 5 total 15").note, "renamed sums_two_lines");
  assert.deepEqual(discount.map((r) => [r.id, r.note, r.state]), [["ten-off", "split 1 of 2", "proposed"], ["ten-off-2", "split 2 of 2", "done"]]);
});

test("a test no listed case names still shows, under other tests; with no scenarios every test is one group", () => {
  const model = taskTests({ tree, rows: ROWS, tests: { perTest: { "stray-test": { red, green } } } });
  assert.deepEqual(model.groups.at(-1).rows.map((r) => [r.id, r.state]), [["stray-test", "done"]]);
  assert.equal(model.groups.at(-1).description, "Other tests");

  const bare = taskTests({ tests: { perTest: { a: { red, green } } }, order: ["a", "b"] });
  assert.deepEqual(bare.groups.map((group) => [group.description, group.rows.map((r) => [r.id, r.state])]), [["Tests", [["a", "done"], ["b", "proposed"]]]]);
});

// "already passed" means pb saw the test fail under a tiny change to its code (shared-node/mutation-proof.mjs); a record from
// before that proof says only that it passed.
test("an already passed test says pb saw it fail under a tiny change to its code only when pb proved it", () => {
  const proof = { files: ["src/a.mjs"], ref: "b".repeat(40), what: "before the task", mutation: "before", exitCode: 1, excerpt: "1 failed" };
  const whyOf = (covered) => taskTests({ tests: { perTest: { a: { covered } } }, order: ["a"] }).groups[0].rows[0].why;

  assert.match(whyOf({ done: true, proof }), /pb saw it fail under a tiny change to the code it tests/);
  assert.equal(whyOf({ done: true }), "it passed before any new code, so no new code was needed");
});

// A sample page read "1 of 5 done · 1 already passed · 3 to go" in its header, "2 of 5 test cases done" on its bar and
// "2 of 3 finished" on a scenario: three counts of one thing. Every place counts the tests the pane counts (testCounts over
// the test list, cut tests off, a case with no test yet not counted) and says it in the pane's sentence.
test("the counts are the pane's: its tests, the cut ones off, a case with no test yet not counted", () => {
  const model = taskTests({ tree, rows: ROWS, tests: TESTS, current: { item: "adds-tax", phase: "GREEN" } });
  const list = testListOf(ROWS.map((r) => r.test_id), TESTS).tests;

  assert.deepEqual(model.counts, { ...testCounts({ tests: list.map((test_id) => ({ test_id })), perTest: PER_TEST }), cut: 1 });
  assert.deepEqual(model.counts, { total: 4, done: 1, covered: 1, cut: 1 });
});

test("each scenario box says its own count in the same sentence as the header", () => {
  const model = taskTests({ tree, rows: ROWS, tests: TESTS, current: { item: "adds-tax", phase: "GREEN" } });
  const html = testGroupsHtml(model);
  const counts = [...html.matchAll(/<span class="tt-count">([^<]*)<\/span>/g)].map(([, text]) => text);

  assert.deepEqual(counts, ["2 of 3 pass · 1 to go (1 needed no new code)", "0 of 1 pass · 1 to go · 1 cut"]);
  assert.deepEqual(model.groups.map((group) => group.counts), [{ total: 3, done: 1, covered: 1, cut: 0 }, { total: 1, done: 0, covered: 0, cut: 1 }]);
  const after = testGroupsHtml(model, { settled: true });
  assert.ok(after.includes('<span class="tt-count">2 of 3 pass · 1 not passing (1 needed no new code)</span>'), "after the build, the settled sentence");
});

test("a rename or split reads after the test's name, in its own quiet style", () => {
  const renamed = { "sums-two": [{ test_function: "sums_two_lines" }] };
  const html = testGroupsHtml(taskTests({ tree, rows: ROWS, tests: { perTest: PER_TEST, renamed } }));

  assert.ok(html.includes('<h3><small>test 1</small> sums two</h3> <span class="tt-note">· renamed sums_two_lines</span>'), html);
});

test("the groups render as folds: scenarios as groups, test cases as rows with a state pill and a short why", () => {
  const model = taskTests({ tree, rows: ROWS, tests: TESTS, current: { item: "adds-tax", phase: "GREEN" } });
  const html = testGroupsHtml(model);

  assert.match(html, /<details open>\s*<summary><h3>An order sums its lines<\/h3>/, "a group with work left starts open");
  assert.ok(html.includes('<span class="pill is-done">✓ needed no new code</span>'), "an already passed case is a passing pill");
  assert.ok(html.includes('<article class="is-running" id="now">'), "the case worked on now is the anchor the header links to");
  assert.ok(!/covered/.test(html), "no word covered");
  const done = testGroupsHtml(taskTests({ tree: [{ ...tree[0], cases: tree[0].cases.slice(0, 2) }], rows: ROWS.slice(0, 2), tests: { perTest: { "sums-two": { red, green }, "sums-none": { red, green } } } }));
  assert.match(done, /<details>\s*<summary><h3>An order sums its lines<\/h3>/, "a finished group starts folded");
});

test("a long text is escaped, and a caller's detail folds under the row", () => {
  const model = taskTests({ tree: scenarioTree([{ scenario_id: "s", description: "<b>", test_cases: [{ test_case_id: "c", description: "a < b" }] }]), rows: [row("t", "c", "s")], tests: { perTest: { t: { red } } } });
  const html = testGroupsHtml(model, { detail: () => ({ tries: "<table><tr><td>RED</td></tr></table>" }) });

  assert.ok(html.includes("<h3>&lt;b&gt;</h3>") && html.includes("a &lt; b"));
  assert.match(html, /<details class="tries">\s*<summary>tries<\/summary>\s*<table>/);
});

test("the now box names the step and the case being worked on, or what the run does when no test is current", () => {
  const model = taskTests({ tree, rows: ROWS, tests: TESTS, current: { item: "adds-tax", phase: "GREEN" } });
  assert.match(nowHtml(model, { step: "build test by test" }), /GREEN[\s\S]*<a href="#now">Tax is added once<\/a>[\s\S]*An order sums its lines/);
  assert.match(nowHtml(taskTests({ tree, rows: [], tests: {} }), { step: "write test scenarios" }), /write test scenarios/);
  assert.match(nowHtml(taskTests({ tree, rows: ROWS, tests: TESTS }), { step: null }), /Nothing is running/);
});
