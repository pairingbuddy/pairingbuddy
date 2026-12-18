// A Mend whose conflict touches only prose (no code, no test file) takes the light route: the resolve step the run already
// has (the session resolves the markers inside the run, pb commits them) and one final check, the full suite with lint
// and no marker left, instead of intake, scenarios, the build and the safety-net review. Code conflicts keep the full
// route. The rule, with no repo; light-mend-cli.test.mjs runs it through pb.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { graphFor, loadStages, needsTestSelection, safetyNetStages } from "../../shared-node/stages.mjs";
import { statedType, statedTypeSource } from "../../shared-node/stated-type.mjs";
import { CODE_MEND_TYPE, LIGHT_MEND_TYPE, conflictMendTask, mendTask, mendTaskType, nothingToMend, pinnedRoute, textOnlyConflict } from "../../shared-node/unit-end.mjs";

const ROOT = new URL("../..", import.meta.url).pathname;
const merge = (files) => ({ sha: "dc12f00".padEnd(40, "1"), target: "origin/main", files });
const titleFor = (m) => conflictMendTask("T8a", 1, m).title;
const inTests = (path) => path.startsWith("tests/");

describe("textOnlyConflict", () => {
  test("prose files only: README, docs and changelogs", () => {
    assert.equal(textOnlyConflict(["README.md", "docs/guide.rst", "NOTES.txt", "CHANGELOG.md"]), true);
  });

  test("any code file takes the full route", () => {
    assert.equal(textOnlyConflict(["README.md", "src/app.mjs"]), false);
    assert.equal(textOnlyConflict(["package.json"]), false);
  });

  test("a prose file a test runner reads as a test is a test: full route", () => {
    assert.equal(textOnlyConflict(["tests/fixtures/expected.md"], inTests), false);
  });

  test("no file is no conflict to route", () => {
    assert.equal(textOnlyConflict([]), false);
  });
});

describe("mendTaskType", () => {
  test("the pending merge's own Mend over prose opens on the light route", () => {
    const m = merge(["README.md"]);
    assert.equal(mendTaskType({ title: titleFor(m), merge: m }), LIGHT_MEND_TYPE);
  });

  test("a code conflict's own Mend opens on the code mend route: pb knows its type, so no classifier is asked", () => {
    const code = merge(["src/app.mjs"]);
    assert.equal(mendTaskType({ title: titleFor(code), merge: code }), CODE_MEND_TYPE);
  });

  test("another task, or a Mend of another merge, is no Mend pb types (intake decides its type)", () => {
    assert.equal(mendTaskType({ title: "Task 3: Add the export", merge: merge(["README.md"]) }), null);
    assert.equal(mendTaskType({ title: titleFor({ ...merge(["README.md"]), sha: "3f556b5".padEnd(40, "0") }), merge: merge(["README.md"]) }), null);
    assert.equal(mendTaskType({ title: titleFor(merge(["README.md"])), merge: null }), null);
  });

  // Live, 2026-12-17: unit 008's Mend 2 named a merge already resolved on the branch; intake typed it a config change, and
  // its config step "changed nothing" on attempt after attempt, each counted a failure.
  test("a Mend with nothing left to resolve on the branch takes the light route: it only verifies, whatever merge it names", () => {
    const named = { ...merge(["src/app.mjs"]), sha: "3f556b5".padEnd(40, "0") };
    assert.equal(mendTaskType({ title: titleFor(named), merge: merge(["README.md"]), nothingLeft: true }), LIGHT_MEND_TYPE);
    assert.equal(mendTaskType({ title: titleFor(named), merge: null, nothingLeft: true }), LIGHT_MEND_TYPE);
    assert.equal(mendTaskType({ title: titleFor(named), merge: null, nothingLeft: false }), null, "markers or unmerged paths left: intake decides");
    assert.equal(mendTaskType({ title: "Task 3: Add the export", merge: null, nothingLeft: true }), null, "only a conflict Mend");
    const code = merge(["src/app.mjs"]);
    assert.equal(mendTaskType({ title: titleFor(code), merge: code, nothingLeft: true }), CODE_MEND_TYPE, "the pending merge's own Mend keeps its route");
  });

  test("nothing left to mend: no marker in a tracked file and no unmerged path", () => {
    assert.equal(nothingToMend({ markedFiles: [], unmerged: [] }), true);
    assert.equal(nothingToMend({ markedFiles: ["CHANGELOG.md"], unmerged: [] }), false);
    assert.equal(nothingToMend({ markedFiles: [], unmerged: ["src/a.mjs"] }), false);
  });

  test("a test file among them takes the code mend route", () => {
    const m = merge(["tests/fixtures/expected.md"]);
    assert.equal(mendTaskType({ title: titleFor(m), merge: m, isTestFile: inTests }), CODE_MEND_TYPE);
  });
});

describe("the code mend route in the stage graph", () => {
  const contract = loadStages(ROOT);
  const lenses = JSON.parse(readFileSync(`${ROOT}contracts/lenses.json`, "utf8"));

  test("one stage, the safety net every code task ends on: its review, the docs and the full suite, then the sign-off", () => {
    assert.deepEqual(graphFor(contract, CODE_MEND_TYPE).stages, ["code-safety-net"]);
    const [node] = contract.taskTypes[CODE_MEND_TYPE].nodes;
    assert.deepEqual(node, contract.taskTypes.new_feature.nodes.at(-1), "the same task-end evidence as every code route");
    assert.equal(needsTestSelection(contract, CODE_MEND_TYPE), false);
  });

  test("pb opens it, never the classifier", () => {
    assert.ok(!contract.migratedTypes.includes(CODE_MEND_TYPE));
  });

  test("its review checks the merge kept both sides' behaviour", () => {
    const row = lenses.rows.find(({ stage, taskTypes }) => stage === "code-safety-net" && taskTypes?.includes(CODE_MEND_TYPE));
    assert.ok(row.lenses.some(({ name }) => name === "existing-behaviour"), JSON.stringify(row));
  });
});

describe("a run that intake and G:type judged takes the Mend's pinned route", () => {
  const atType = { kind: "code", taskType: "refactoring", stage: { name: "intake", status: "done", attempt: 1 }, stages: [{ name: "intake", status: "done", attempt: 1 }], gates: {}, needsHuman: { gate: "G:type", reason: "the classifier is unsure", seq: 4 } };

  test("waiting at G:type, it goes on along the pinned route: the question goes, as pb answers it", () => {
    const routed = pinnedRoute(atType, CODE_MEND_TYPE);
    assert.equal(routed.taskType, CODE_MEND_TYPE);
    assert.equal(routed.needsHuman, null);
    assert.equal(Object.hasOwn(routed.gates, "G:type"), false);
  });

  test("a run past G:type, or already on its route, keeps its own", () => {
    assert.equal(pinnedRoute({ ...atType, stages: [...atType.stages, { name: "code-refactor-scope", status: "done", attempt: 1 }] }, CODE_MEND_TYPE), null);
    assert.equal(pinnedRoute({ ...atType, taskType: CODE_MEND_TYPE, needsHuman: null }, CODE_MEND_TYPE), null);
    assert.equal(pinnedRoute({ ...atType, stage: { name: "intake", status: "active", attempt: 2 } }, CODE_MEND_TYPE), null);
  });
});

describe("the Mend of a red full suite states its type", () => {
  test("a red suite is a bug to fix: pb writes bug_fix into the task, so intake classifies nothing", () => {
    const { text } = mendTask("T8a", 1, { head: "a".repeat(40), failing: [{ runner: "unit", exitCode: 1, failures: ["t1"] }] });
    assert.equal(statedType(text, contract().migratedTypes), "bug_fix");
    assert.equal(statedTypeSource(text, contract().migratedTypes), "pb");
  });
});

const contract = () => loadStages(ROOT);

describe("the light route in the stage graph", () => {
  const contract = loadStages(ROOT);

  test("one stage, the final check: the full suite (with lint) and the sign-off at the task's end", () => {
    const graph = graphFor(contract, LIGHT_MEND_TYPE);
    assert.deepEqual(graph.stages, ["mend-safety-net"]);
    const [node] = contract.taskTypes[LIGHT_MEND_TYPE].nodes;
    assert.deepEqual(node.evidence, ["tests:full"]);
    assert.equal(node.gate, "G:task-end");
  });

  test("it closes a task as the safety net does, so publish counts it, and it builds no test", () => {
    assert.ok(safetyNetStages(contract).includes("mend-safety-net"));
    assert.equal(needsTestSelection(contract, LIGHT_MEND_TYPE), false);
  });

  test("pb opens it, never the classifier: it is no type intake can pick", () => {
    assert.ok(!contract.migratedTypes.includes(LIGHT_MEND_TYPE));
  });

  test("its workflow runs the full suite and finishes, and spawns no agent but the runner", () => {
    const source = readFileSync(`${ROOT}workflows-src/stages/mend-safety-net.mjs`, "utf8");
    assert.match(source, /'test --full', 'stage finish'/);
    assert.doesNotMatch(source, /pbAgent\(/);
  });
});
