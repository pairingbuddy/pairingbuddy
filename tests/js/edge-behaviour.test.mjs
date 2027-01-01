// No new behaviour without a test, at the edge. Live, a document-template feature (2026-12-17): the build's tests missed
// sections of the target mock, and the safety net's fixers then wrote the missing sections themselves, outside RED and
// GREEN. Every step that may write production code outside a cycle (a fix, a mend, the docs step, a config change, a
// refactor) is judged here on its own diff, in code: new behaviour goes back to the build as a new test case.
import { test } from "node:test";
import assert from "node:assert/strict";

import { EDGE_NEW_LINES, acceptanceGaps, codeFilesOf, edgeBehaviourProblem, edgeGapsReport, newBehaviourOf, newCodeLines, edgeGapStates, pendingEdgeGaps, unbuiltEdgeGaps, withEdgeGaps } from "../../shared-node/edge-behaviour.mjs";

// Live (2026-12-25): pb cut a test that skips unless a local service runs, and the review's gap for the same behaviour sent
// the build back to plant it again, where it met the same missing service. Live (pb 4be41d3e): a case the session took
// out of the task was counted as owed at the task's end, and the build wrote it anyway. A cut is a declared act: a gap it
// names, or one a cut test was written for, leaves the task, left to the human with the cut's reason; any other stays open.
test("a gap that is cut, or whose test is cut, is left to the human with the cut's reason; any other stays open", () => {
  const tests = {
    edgeGaps: [{ id: "edge-1", text: "deleting a stored widget is refused" }, { id: "orders-held", text: "orders over the limit are held" }, { id: "edge-3", text: "another behaviour" }, { id: "edge-4", text: "a widget is renamed", doubt: "an earlier doubt" }],
    cut: [{ id: "t0", reason: "pb cut it: its file skips it unless NEEDS_SERVICE is set", blocked: "NEEDS_SERVICE" }, { id: "orders-held", reason: "left until the orders unit is on the branch" }, { id: "t4", reason: "another reason" }],
  };
  const rows = [{ test_id: "t0", test_case_id: "edge-1", scenario_id: "edge-1" }, { test_id: "t4", test_case_id: "edge-4", scenario_id: "edge-4" }];

  const states = edgeGapStates({ tests, rows });

  assert.deepEqual(states.map(({ id, doubt }) => [id, doubt]), [
    ["edge-1", "it was cut from the task: pb cut it: its file skips it unless NEEDS_SERVICE is set"],
    ["orders-held", "it was cut from the task: left until the orders unit is on the branch"],
    ["edge-3", undefined],
    ["edge-4", "an earlier doubt"],
  ]);
  assert.deepEqual(unbuiltEdgeGaps({ tests, rows }).map(({ id }) => id), ["edge-3"]);
});
import { handoffProblem } from "../../shared-node/stage-run.mjs";

const lines = (n, prefix = "line") => Array.from({ length: n }, (_, i) => `  out.push("${prefix} ${i}");`).join("\n");
const file = (path, before, after) => ({ path, before, after });
const sections = (n) => file("src/render.mjs", "export function render() {\n  return out;\n}\n", `export function render() {\n${lines(n)}\n  return out;\n}\n`);

// A test is known by its name or its folder, never by the configured test directories: tests often sit beside the code,
// and then the test directories are the source folders. Live (2026-12-18): 12 code files changed and pb saw none.
test("a code file is code unless its name or its folder says test, whatever the test directories", () => {
  const layouts = {
    "colocated TypeScript": [["src/foo.ts", "src/ui/Bar.tsx"], ["src/foo.test.ts", "src/ui/Bar.spec.tsx", "src/__tests__/baz.ts"]],
    "a Python tests folder": [["app/models.py"], ["tests/test_models.py", "tests/conftest.py", "app/models_test.py"]],
    "Go beside its tests": [["pkg/server.go"], ["pkg/server_test.go"]],
    "Java and C#": [["src/main/Order.java", "Shop/Cart.cs"], ["src/test/OrderTest.java", "Shop/CartTests.cs", "spec/cart_spec.rb"]],
  };
  for (const [layout, [code, tests]] of Object.entries(layouts)) assert.deepEqual(codeFilesOf([...code, ...tests, "README.md"]), code, layout);
});

test("new code lines are the code a change adds: not blank, not a comment, not an import, and not moved from elsewhere in the change", () => {
  const moved = "  const total = items.reduce((a, b) => a + b, 0);";
  const files = [
    file("src/a.mjs", `function a() {\n${moved}\n}\n`, "function a() {\n  return total(items);\n}\n"),
    file("src/total.mjs", null, `import { x } from "./x.mjs";\n// the sum\n\nexport function total(items) {\n${moved}\n  return total;\n}\n`),
    file("tests/a.test.mjs", "", "assert.equal(total([1]), 1);\n"),
    file("README.md", "", "a new paragraph\n"),
  ];

  assert.deepEqual(newCodeLines(files).map(({ path, line }) => [path, line]), [
    ["src/a.mjs", "return total(items);"],
    ["src/total.mjs", "export function total(items) {"],
    ["src/total.mjs", "return total;"],
  ]);
});

test("a fix that adds more new code than a fix takes, with no failing test first, is new behaviour", () => {
  const problem = edgeBehaviourProblem({ step: "fix", files: [sections(EDGE_NEW_LINES + 1)] });

  assert.equal(problem.kind, "new-behaviour");
  assert.match(problem.text, /new behaviour/);
  assert.match(problem.text, /new_behaviour/);
  assert.match(problem.text, /src\/render\.mjs/);
  assert.match(problem.text, /pb question add --new-behaviour/, "a rework recommended for it is pointed at the build");
});

test("a fix of existing code, or a refactor that only moves code, is no new behaviour", () => {
  assert.equal(edgeBehaviourProblem({ step: "fix", files: [sections(3)] }), null);
  const body = lines(EDGE_NEW_LINES * 2);
  const moved = [file("src/a.mjs", `function a() {\n${body}\n}\n`, "function a() {\n  return b();\n}\n"), file("src/b.mjs", null, `export function b() {\n${body}\n}\n`)];
  assert.equal(edgeBehaviourProblem({ step: "refactor-step", role: "refactor-code", files: moved }), null);
});

test("every step outside RED and GREEN that may write code takes the same bound: fix, mend, config, refactor-step", () => {
  for (const step of ["fix", "mend", "config", "refactor-step"]) {
    assert.equal(edgeBehaviourProblem({ step, role: "refactor-code", files: [sections(EDGE_NEW_LINES + 1)] })?.kind, "new-behaviour", step);
  }
  for (const step of ["red", "green", "placeholders", "spike-unit"]) {
    assert.equal(edgeBehaviourProblem({ step, files: [sections(EDGE_NEW_LINES + 1)] }), null, step);
  }
});

test("a mend of tests that failed first may write the code they need: their failing runs are its RED", () => {
  assert.equal(edgeBehaviourProblem({ step: "mend", files: [sections(EDGE_NEW_LINES * 3)], failingFirst: true }), null);
});

test("a config change counts no line of a config file, even one written in code", () => {
  const config = file("vite.config.ts", "export default {};\n", `export default {\n${lines(EDGE_NEW_LINES * 2)}\n};\n`);
  assert.equal(edgeBehaviourProblem({ step: "config", files: [config] }), null);
  assert.equal(edgeBehaviourProblem({ step: "config", files: [sections(EDGE_NEW_LINES + 1)] })?.kind, "new-behaviour");
});

test("the docs step changes no line of code, however small, beyond its comments", () => {
  const comment = file("src/a.mjs", "function a() {}\n", "// what a does\nfunction a() {}\n");
  const code = file("src/a.mjs", "function a() {}\n", "function a() { return 1; }\n");

  assert.equal(edgeBehaviourProblem({ step: "docs", files: [comment, file("README.md", "", "more\n")] }), null);
  const problem = edgeBehaviourProblem({ step: "docs", files: [code] });
  assert.equal(problem.kind, "docs-code");
  assert.match(problem.text, /src\/a\.mjs/);
});

test("a refactoring task's code step leaves the tests as they are, but for their imports, so their passing proves the behaviour unchanged", () => {
  const imports = file("tests/a.test.mjs", 'import { a } from "../src/a.mjs";\ntest(a);\n', 'import { a } from "../src/lib/a.mjs";\ntest(a);\n');
  const assertion = file("tests/a.test.mjs", "assert.equal(a(), 1);\n", "assert.equal(a(), 2);\n");

  assert.equal(edgeBehaviourProblem({ step: "refactor-step", role: "refactor-code", files: [imports] }), null);
  const problem = edgeBehaviourProblem({ step: "refactor-step", role: "refactor-code", files: [assertion] });
  assert.equal(problem.kind, "tests-changed");
  assert.match(problem.text, /tests\/a\.test\.mjs/);
  assert.equal(edgeBehaviourProblem({ step: "refactor-step", role: "refactor-tests", files: [assertion] }), null, "a test refactor changes tests by its nature");
  assert.equal(edgeBehaviourProblem({ step: "fix", role: "fix", files: [assertion] }), null, "a fix may reword a test that checks its text");
});

test("the behaviour a return hands to the build is its new_behaviour strings, trimmed, the empty ones dropped", () => {
  assert.deepEqual(newBehaviourOf({ new_behaviour: [" the totals row ", "", 3, "the signature block"] }), ["the totals row", "the signature block"]);
  assert.deepEqual(newBehaviourOf({}), []);
  assert.deepEqual(newBehaviourOf(null), []);
});

test("edge gaps are kept once each, and the pending ones are those no build pass was handed yet", () => {
  const from = { stage: "code-safety-net", attempt: 1, key: "code-safety-net.fix.g1.r1.a1", step: "fix" };
  const once = withEdgeGaps({ perTest: {} }, ["the totals row"], from);
  const twice = withEdgeGaps(once, ["the totals row", "the signature block"], from);

  assert.deepEqual(twice.edgeGaps.map(({ id, text }) => [id, text]), [["edge-1", "the totals row"], ["edge-2", "the signature block"]]);
  assert.deepEqual(twice.perTest, {}, "the rest of the tests record stays");
  const handed = { ...twice, edgeGaps: twice.edgeGaps.map((gap, i) => (i === 0 ? { ...gap, handed: { stage: "code-tdd", attempt: 2 } } : gap)) };
  assert.deepEqual(pendingEdgeGaps({ tests: handed }).map(({ id }) => id), ["edge-2"]);
  assert.deepEqual(pendingEdgeGaps({ tests: {} }), []);
});

test("the gaps go to the build as a coverage report the placeholders step already reads, one gap per behaviour", () => {
  const report = edgeGapsReport([{ id: "edge-1", text: "the totals row", from: { step: "fix" } }, { id: "acceptance-1", text: "`node scripts/compare.mjs` fails", from: { step: "acceptance" } }]);

  assert.equal(report.status, "incomplete");
  assert.deepEqual(report.gaps.map(({ scenario_id: id }) => id), ["edge-1", "acceptance-1"]);
  assert.match(report.gaps[0].description, /the totals row/);
  assert.match(report.gaps[0].description, /failing test/);
  // Live (2026-12-18): the gaps' behaviours already had tests in the repo; any test pb proves fails without the code counts.
  assert.match(report.notes, /existing tests already check a gap, its row's RED names them in already_covered/);
  assert.match(report.notes, /passes at once, new or existing, is fine: it must fail under its RED's mutation/);
  assert.doesNotMatch(report.notes, /predates the branch/, "the proof is the mutation (#295), not the branch's code taken away");
});

test("an acceptance check that fails at the build's end is unmet, unless it failed before the task and the task does not name it", () => {
  const cmd = "node scripts/compare-mock.mjs";
  const other = "node scripts/links.mjs";
  const run = (command, passed) => ({ command, passed, excerpt: passed ? "" : `${command} differs` });

  const unmet = acceptanceGaps({ start: [run(cmd, false), run(other, false)], end: [run(cmd, false), run(other, false)], task: `Render the template\n\nDone when: \`${cmd}\` passes` });
  assert.deepEqual(unmet.map(({ command }) => command), [cmd]);
  assert.match(unmet[0].text, /compare-mock/);

  const broken = acceptanceGaps({ start: [run(other, true)], end: [run(other, false)], task: "Something else" });
  assert.deepEqual(broken.map(({ command }) => command), [other], "one that passed before the task and fails now, the task broke");
  assert.deepEqual(acceptanceGaps({ start: [run(cmd, false)], end: [run(cmd, true)], task: cmd }), [], "the outer RED went GREEN");
  assert.deepEqual(acceptanceGaps({ start: undefined, end: [run(cmd, false)], task: "" }).map(({ command }) => command), [cmd], "with no start on record, nothing excuses it");
});

test("a build with behaviour pb handed back is what the safety net sends the run back for", () => {
  const stage = { name: "code-safety-net", attempt: 1 };
  const from = { stage: "code-safety-net", attempt: 1, key: "code-safety-net.fix.g1.r2.a1", step: "fix" };

  const problem = handoffProblem("code-tdd", "/nowhere", { stage, tests: withEdgeGaps({}, ["the totals row"], from) });
  assert.match(problem, /no test covers/);
  assert.match(problem, /the totals row/);
  assert.equal(handoffProblem("code-tdd", "/nowhere", { stage, tests: {} }), null);
});

// The line count is no proof: a missing section can be a few lines. A change outside RED and GREEN that adds a new
// exported function, a new branch of a dispatch or a new file of production code adds new behaviour, whatever its length.
// A real small fix (a guard, a corrected condition, an extract of code it moves) is none of these.
const fixOf = (...files) => edgeBehaviourProblem({ step: "fix", files });

test("a fix that adds a new exported function, a new branch of a dispatch or a new file of code is new behaviour, however few its lines", () => {
  const exported = file("src/render.mjs", "export function render(out) {\n  return out;\n}\n", "export function render(out) {\n  return out;\n}\n\nexport function totals(rows) {\n  return rows.length;\n}\n");
  const branch = file("src/render.mjs", 'switch (kind) {\n  case "body":\n    return body();\n}\n', 'switch (kind) {\n  case "body":\n    return body();\n  case "totals":\n    return totals();\n}\n');
  const elseIf = file("src/render.py", 'if kind == "body":\n    return body()\n', 'if kind == "body":\n    return body()\nelif kind == "totals":\n    return totals()\n');
  const created = file("src/signature.mjs", null, "const signature = (name) => `-- ${name}`;\nmodule.exports = signature;\n");
  const python = file("app/render.py", "def render(out):\n    return out\n", "def render(out):\n    return out\n\ndef totals(rows):\n    return len(rows)\n");

  for (const [name, change, what] of [["exported", exported, /new exported function `totals`/], ["case", branch, /new branch `case "totals":`/], ["elif", elseIf, /new branch `elif kind == "totals":`/], ["new file", created, /new file src\/signature\.mjs/], ["python def", python, /new exported function `totals`/]]) {
    const problem = fixOf(change);
    assert.equal(problem?.kind, "new-behaviour", name);
    assert.match(problem.text, /^the fix adds new behaviour with no failing test first/, name);
    assert.match(problem.text, what, name);
  }
});

test("a real small fix is no new behaviour: a guard, a corrected condition, an if made an else if, an exported name moved to a new file, a private helper", () => {
  const guard = file("src/render.mjs", "export function render(out) {\n  return out.join();\n}\n", 'export function render(out) {\n  if (out == null) return "";\n  return out.join();\n}\n');
  const condition = file("src/render.mjs", "if (a > b) {\n  x();\n}\n", "if (a >= b) {\n  x();\n}\n");
  const elseIf = file("src/render.mjs", "if (a) {\n  x();\n}\nif (b) {\n  y();\n}\n", "if (a) {\n  x();\n} else if (b) {\n  y();\n}\n");
  const body = "  return rows.reduce((sum, row) => sum + row.total, 0);";
  const moved = [file("src/render.mjs", `function sum(rows) {\n${body}\n}\nexport function render(rows) {\n  return sum(rows);\n}\n`, 'import { sum } from "./sum.mjs";\nexport function render(rows) {\n  return sum(rows);\n}\n'), file("src/sum.mjs", null, `export function sum(rows) {\n${body}\n}\n`)];
  const helper = file("src/render.mjs", "export function render(out) {\n  return out;\n}\n", "function clean(out) {\n  return out.trim();\n}\nexport function render(out) {\n  return clean(out);\n}\n");
  const emptyInit = file("app/__init__.py", null, "");

  for (const [name, files] of [["guard", [guard]], ["condition", [condition]], ["else if", [elseIf]], ["moved", moved], ["helper", [helper]], ["empty init", [emptyInit]]]) {
    assert.equal(fixOf(...files), null, name);
  }
});

test("the structural signs judge a fix, a mend and a config change; a refactor, whose tests prove it changes no behaviour, keeps the line count", () => {
  const exported = file("src/render.mjs", "export function render(out) {\n  return out;\n}\n", "export function render(out) {\n  return out;\n}\nexport function totals(rows) {\n  return rows.length;\n}\n");
  for (const step of ["fix", "mend", "config"]) assert.equal(edgeBehaviourProblem({ step, files: [exported] })?.kind, "new-behaviour", step);
  assert.equal(edgeBehaviourProblem({ step: "refactor-step", role: "refactor-code", files: [exported] }), null);
  assert.equal(edgeBehaviourProblem({ step: "mend", files: [exported], failingFirst: true }), null, "a mend of tests that failed first writes what they need");
  assert.equal(edgeBehaviourProblem({ step: "config", files: [file("vite.config.ts", null, "export default { plugins: [] };\n")] }), null, "a config file is the config change's own");
  assert.equal(fixOf(file("tests/totals.test.mjs", null, "export function helper() {}\n")), null, "a test file is no production code");
});

// Live (2026-12-26): a pure rename (one identifier, its interface and 13 calls, 15 changed lines) was refused as over the
// line limit for one fix, in the refactor step and in the safety net, even in a follow-up made only for it. A line whose
// only change is a renamed identifier is no new code: pb reads the change token by token, with the old name as the new.
const RENAMED_BEFORE = `interface Options {\n  makeSubject: () => Thing;\n}\nexport function check({ makeSubject }: Options) {\n${Array.from({ length: 13 }, (_, i) => `  expect(makeSubject().step${i}()).toBe(${i});`).join("\n")}\n}\n`;
const renamed = (text) => text.replaceAll("makeSubject", "makeHarness");

test("a rename of one identifier is no new code, however many lines it touches, in a fix or a refactor step", () => {
  const change = file("src/contract.ts", RENAMED_BEFORE, renamed(RENAMED_BEFORE));

  assert.deepEqual(newCodeLines([change]), []);
  assert.equal(fixOf(change), null);
  assert.equal(edgeBehaviourProblem({ step: "refactor-step", role: "refactor-code", files: [change] }), null);
});

test("a rename across files, the declaration in one and its calls in another, is no new code", () => {
  const declared = "export function makeSubject() {\n  return new Thing();\n}\n";
  const calls = `import { makeSubject } from "./subject";\n${Array.from({ length: 14 }, (_, i) => `const thing${i} = makeSubject();`).join("\n")}\n`;

  assert.equal(fixOf(file("src/subject.ts", declared, renamed(declared)), file("src/use.ts", calls, renamed(calls))), null);
});

test("a rename hides no new code beside it: the lines it adds still count", () => {
  const before = "export function render(makeSubject) {\n  return makeSubject();\n}\n";
  const after = `export function render(makeHarness) {\n${lines(EDGE_NEW_LINES + 1)}\n  return makeHarness();\n}\n`;

  assert.equal(newCodeLines([file("src/render.mjs", before, after)]).length, EDGE_NEW_LINES + 1);
});

// Live (2026-12-27): the only red check was a formatter on one file; the fix reflowed one call and pb refused it. A
// formatter's change (a call split over lines, quotes, a trailing comma, a semicolon) adds no code.
test("a formatter's reflow of one call over many lines is no new code", () => {
  const args = Array.from({ length: 14 }, (_, i) => `arg${i}`);
  const before = `export function up(db) {\n  return db.run('table', ${args.join(", ")})\n}\n`;
  const after = `export function up(db) {\n  return db.run(\n    "table",\n${args.map((arg) => `    ${arg},`).join("\n")}\n  );\n}\n`;

  assert.deepEqual(newCodeLines([file("src/migration.ts", before, after)]), []);
  assert.equal(fixOf(file("src/migration.ts", before, after)), null);
});
