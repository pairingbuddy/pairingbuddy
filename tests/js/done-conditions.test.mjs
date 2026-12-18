// A plan task's stated done conditions are checked before its box is ticked. Live, plan task 132a (2026-12-17): its
// acceptance line "No `.py` file remains in the repo." was unmet (16 .py files, with pyproject.toml and uv.lock, were
// still there) and pb ticked the task anyway. The family: every acceptance line of the task text, each listed met, unmet
// or left to the review, with its evidence; the ones a file list or a search can settle are checked in code.
import { test } from "node:test";
import assert from "node:assert/strict";

import { checkOf, doneConditionsOf, doneConditionsStop, judgedConditions, unmetConditions, unmetText } from "../../shared-node/done-conditions.mjs";
import { BLOCKED } from "../../shared-node/stop-codes.mjs";
import { PARK, STOP_ROUTES } from "../../shared-node/auto-route.mjs";
import { askProblems } from "../../shared-node/ask-evidence.mjs";

const TASK_132A = `Move the test suite to Node

  **Goal:** The repo has one language.

  **What to build:** Port the remaining Python tests to \`node:test\`.

  **Acceptance criteria:**
  - No \`.py\` file remains in the repo.
  - The test count does not fall, except for tests with no remaining subject, each listed in the PR.
  - Mutation checks on a sample of ported structural tests
    still kill their mutants.

  **Architecture docs:** D15.`;

test("the done conditions are the task's acceptance lines, a wrapped line joined, and nothing after the next heading", () => {
  assert.deepEqual(doneConditionsOf(TASK_132A), [
    "No `.py` file remains in the repo.",
    "The test count does not fall, except for tests with no remaining subject, each listed in the PR.",
    "Mutation checks on a sample of ported structural tests still kill their mutants.",
  ]);
});

test("a Done when block, an inline Done when line and a numbered list are done conditions too", () => {
  assert.deepEqual(doneConditionsOf("**Steps:**\n1. do it\n\n**Done when:**\n1. `docs/old.md` is removed.\n2. Nothing imports `legacy-x`."), ["`docs/old.md` is removed.", "Nothing imports `legacy-x`."]);
  assert.deepEqual(doneConditionsOf("Fix the thing. Done when: no `*.orig` file is left."), ["no `*.orig` file is left."]);
  assert.deepEqual(doneConditionsOf("A task with no acceptance lines."), []);
});

test("the conditions a file list or a search settles are told apart from the ones only a review can judge", () => {
  assert.deepEqual(checkOf("No `.py` file remains in the repo."), { kind: "absent", globs: ["**/*.py"] });
  assert.deepEqual(checkOf("No .py remains"), { kind: "absent", globs: ["**/*.py"] });
  assert.deepEqual(checkOf("No `*.orig` files are left under `src/`."), { kind: "absent", globs: ["*.orig"], within: "src" });
  assert.deepEqual(checkOf("`tests/test_js_suite.py` is removed."), { kind: "absent", globs: ["tests/test_js_suite.py", "tests/test_js_suite.py/**"] });
  assert.deepEqual(checkOf("pyproject.toml and uv.lock are deleted"), { kind: "absent", globs: ["pyproject.toml", "pyproject.toml/**", "uv.lock", "uv.lock/**"] });
  assert.deepEqual(checkOf("`scripts/capture.mjs` exists."), { kind: "present", globs: ["scripts/capture.mjs", "scripts/capture.mjs/**"] });
  assert.deepEqual(checkOf("Nothing imports `shared-node/old.mjs`."), { kind: "no-text", what: "imports", needle: "shared-node/old.mjs", scope: null });
  assert.deepEqual(checkOf("No doc links to `docs/plans/`."), { kind: "no-text", what: "links to", needle: "docs/plans/", scope: "docs" });
  assert.deepEqual(checkOf("The test count does not fall."), { kind: "suite" });
  assert.equal(checkOf("No conflict marker (<<<<<<<, =======, >>>>>>>) is left in those files."), null);
  assert.equal(checkOf("Each pattern fails when its target is put back."), null);
  assert.equal(checkOf("No `identify-*` call remains on new paths."), null, "a glob with no extension or folder names files only when the line says so");
  assert.deepEqual(checkOf("No `tmp-*` file remains."), { kind: "absent", globs: ["tmp-*"] });
});

const FILES = ["cli/pb.mjs", "tests/conftest.py", "tests/test_a.py", "pyproject.toml", "docs/guide.md", "README.md", "src/x.mjs"];
const TEXTS = { "docs/guide.md": "see docs/plans/x.md\n", "README.md": "no link\n", "src/x.mjs": 'import { y } from "../shared-node/old.mjs";\n', "cli/pb.mjs": "// mentions shared-node/old.mjs in a comment\n" };
const facts = { files: FILES, readText: (file) => TEXTS[file] ?? "", suite: null };

test("each condition is judged with its evidence: the files left, the lines that still import or link, and what pb cannot judge", () => {
  const rows = judgedConditions("**Acceptance criteria:**\n- No `.py` file remains.\n- `pyproject.toml` is removed.\n- Nothing imports `shared-node/old.mjs`.\n- No doc links to `docs/plans/`.\n- `cli/pb.mjs` exists.\n- The docs read well.", facts);
  assert.deepEqual(rows.map(({ met }) => met), [false, false, false, false, true, null]);
  assert.match(rows[0].evidence, /2 files still match: tests\/conftest\.py, tests\/test_a\.py/);
  assert.match(rows[1].evidence, /pyproject\.toml/);
  assert.match(rows[2].evidence, /src\/x\.mjs:1/);
  assert.doesNotMatch(rows[2].evidence, /cli\/pb\.mjs/, "a comment that names it is no import");
  assert.match(rows[3].evidence, /docs\/guide\.md:1/);
  assert.match(rows[4].evidence, /cli\/pb\.mjs/);
  assert.match(rows[5].evidence, /the review judges it/);
});

test("the count condition reads the suite's own shrink judgment, and is left to the review when no full run is on record", () => {
  const condition = "**Acceptance criteria:**\n- The test count does not fall.";
  assert.equal(judgedConditions(condition, { ...facts, suite: { shrink: [{ kind: "count", text: "8 tests before the task, 5 now" }] } })[0].met, false);
  assert.match(judgedConditions(condition, { ...facts, suite: { shrink: [{ kind: "count", text: "8 tests before the task, 5 now" }] } })[0].evidence, /8 tests before the task, 5 now/);
  assert.equal(judgedConditions(condition, { ...facts, suite: {} })[0].met, true);
  assert.equal(judgedConditions(condition, facts)[0].met, null);
});

test("the unmet ones, in one text that names each condition and its evidence", () => {
  const rows = judgedConditions("**Acceptance criteria:**\n- No `.py` file remains.\n- `cli/pb.mjs` exists.", facts);
  assert.deepEqual(unmetConditions(rows).map(({ condition }) => condition), ["No `.py` file remains."]);
  assert.match(unmetText(unmetConditions(rows)), /^The task's done conditions are not met: "No `\.py` file remains\." \(2 files still match/);
});

// The family of the T8c edge-gap stop (Task 121): done conditions still unmet once the safety net had its one more run
// are a stop that sets the unit aside, naming each condition, its evidence and what was tried, never a bare refusal.
test("unmet conditions past the safety net's rerun are a stop naming each one, its evidence and what was tried", () => {
  const rows = judgedConditions("**Acceptance criteria:**\n- No `.py` file remains.", facts);

  const stop = doneConditionsStop(unmetConditions(rows), { sentBack: 1, hasNet: true });

  assert.equal(stop.code, BLOCKED);
  assert.equal(STOP_ROUTES[stop.code], PARK);
  assert.match(stop.failing[0], /^"No `\.py` file remains\." \(2 files still match/);
  assert.match(stop.tried, /sent back to the safety-net review once/);
  assert.deepEqual(askProblems({ evidence: { failed: stop.failing, tried: stop.tried }, choices: stop.options.map((does) => ({ label: "Answer", does })), ask: stop.detail }), []);
  assert.match(doneConditionsStop(unmetConditions(rows), { sentBack: 0, hasNet: false }).tried, /no safety-net review/);
});
