// A Mend whose conflict touches only prose (no code, no test file) takes the light route: the resolve step the run already
// has (the session resolves the markers inside the run, pb commits them) and one final check, the full suite with lint
// and no marker left, instead of intake, scenarios, the build and the safety-net review. Code conflicts keep the full
// route. The rule, with no repo; light-mend-cli.test.mjs runs it through pb.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { graphFor, loadStages, needsTestSelection, safetyNetStages } from "../../shared-node/stages.mjs";
import { LIGHT_MEND_TYPE, conflictMendTask, mendTaskType, textOnlyConflict } from "../../shared-node/unit-end.mjs";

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

  test("a code conflict, another task, or a Mend of another merge opens on the full route (intake decides its type)", () => {
    const code = merge(["src/app.mjs"]);
    assert.equal(mendTaskType({ title: titleFor(code), merge: code }), null);
    assert.equal(mendTaskType({ title: "Task 3: Add the export", merge: merge(["README.md"]) }), null);
    assert.equal(mendTaskType({ title: titleFor({ ...merge(["README.md"]), sha: "3f556b5".padEnd(40, "0") }), merge: merge(["README.md"]) }), null);
    assert.equal(mendTaskType({ title: titleFor(merge(["README.md"])), merge: null }), null);
  });

  test("a test file among them keeps the full route", () => {
    const m = merge(["tests/fixtures/expected.md"]);
    assert.equal(mendTaskType({ title: titleFor(m), merge: m, isTestFile: inTests }), null);
  });
});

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
