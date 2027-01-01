// H3 across every path that ends or ships work: each reads a recorded green full suite on HEAD's content, and none takes
// "no record", a failed record, a record at another HEAD, or the step tier's record (tests.checkpoint) as green.
// Pure: no git, no CLI. The CLI wiring of task end is in pb-task-end.test.mjs.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { fullRunStanding, fullSuiteStage, greenWorkAt, lastGreenSha, lastTaskGreen } from "../../shared-node/full-suite.mjs";
import { publishSteps } from "../../shared-node/publish.mjs";

const HEAD = "a".repeat(40);
const OLD = "b".repeat(40);
const TREE = "c".repeat(40);
const OTHER_TREE = "d".repeat(40);

// The records a path can find, the step tier's included: it lands in tests.checkpoint, so the full record is absent.
const RECORDS = {
  none: undefined,
  "step tier only": undefined,
  failed: { passed: false, head: HEAD, tree: TREE },
  stale: { passed: true, head: OLD, tree: OTHER_TREE },
  green: { passed: true, head: HEAD, tree: TREE },
};
const GREEN_ONLY = { none: false, "step tier only": false, failed: false, stale: false, green: true };

const task = (fullSuite) => ({ title: "Task A", stages: ["code-safety-net"], gateSources: {}, blocking: [], lenses: { "safety-net": { a: 1 } }, fullSuite: fullSuite === undefined ? null : { passed: fullSuite.passed, head: fullSuite.head }, headSha: HEAD });

const publishFacts = (over = {}) => ({
  unit: { branch: "feat/x", tasks: [task(RECORDS.green)], commits: [HEAD] },
  runStop: null, publishMode: undefined, coordination: null, commits: [HEAD], taskRunOpen: false, changedConfigs: [], approval: "human", voidReason: null, lint: { status: "ok", ok: true, failures: [] },
  safetyNets: ["code-safety-net"], planBoxes: null, planProblem: null, head: HEAD, dirty: [],
  branchProblem: null, branchIsProtected: false, currentBranch: "feat/x", branchTip: HEAD, remoteSha: null,
  ...over,
});
const suiteRefused = (plan) => plan.refusals.some((reason) => /full.suite/i.test(reason));

// Each path, asked whether a record lets it go on.
const PATHS = {
  "task end": (record) => fullRunStanding(record, HEAD, TREE) === "green",
  "publish as a PR": (record) => !suiteRefused(publishSteps(publishFacts({ unit: { branch: "feat/x", tasks: [task(record)], commits: [HEAD] } }))),
  "publish closing locally (publish: none)": (record) => !suiteRefused(publishSteps(publishFacts({ publishMode: "none", unit: { branch: "feat/x", tasks: [task(record)], commits: [HEAD] } }))),
  "publish of a rebased fix unit": (record) => {
    const unit = { branch: "fix/x", fixOf: "feat/x", tasks: [], commits: [], rebaseSuite: record === undefined ? undefined : { passed: record.passed, head: record.head } };
    return !suiteRefused(publishSteps(publishFacts({ unit, commits: [], approvedHead: HEAD, remoteSha: OLD, remoteRebased: true, rewritten: "publishing fix/x force-pushes it" })));
  },
  "park: dependants stack on a green unit": (record) => lastTaskGreen({ tasks: [task(record)] }, HEAD, []),
  "park: dependants of a unit not green stack on its last green commit": (record) => lastGreenSha({ baseSha: OLD, tasks: [task(record)] }) === HEAD,
};

describe("every path that ends or ships work takes only a green full suite on HEAD", () => {
  for (const [path, goesOn] of Object.entries(PATHS)) {
    for (const [kind, record] of Object.entries(RECORDS)) {
      test(`${path}: ${kind} ${GREEN_ONLY[kind] ? "goes on" : "is refused"}`, () => {
        assert.equal(goesOn(record), GREEN_ONLY[kind]);
      });
    }
  }
});

describe("fullRunStanding", () => {
  test("no record is missing, not green", () => assert.equal(fullRunStanding(undefined, HEAD, TREE), "missing"));
  test("a failed record is failed", () => assert.equal(fullRunStanding(RECORDS.failed, HEAD, TREE), "failed"));
  test("a record at another HEAD with another tree has moved", () => assert.equal(fullRunStanding(RECORDS.stale, HEAD, TREE), "moved"));
  test("a record at another HEAD with HEAD's tree stands", () => assert.equal(fullRunStanding({ passed: true, head: OLD, tree: TREE }, HEAD, TREE), "green"));
  test("a record with no tree at another HEAD has moved", () => assert.equal(fullRunStanding({ passed: true, head: OLD }, HEAD, TREE), "moved"));
});

// A red record is a fact only for the inputs it ran under (auto-loop.mjs parkInputs: the guidance, the config, pb's build):
// once they moved it says nothing of now, so it runs again rather than stop the run on it for ever.
describe("fullRunStanding, given the inputs of now", () => {
  const NOW = "inputs-now";
  test("a failed record under other inputs has moved", () => assert.equal(fullRunStanding({ ...RECORDS.failed, inputs: "inputs-then" }, HEAD, TREE, NOW), "moved"));
  test("a failed record with no inputs recorded has moved", () => assert.equal(fullRunStanding(RECORDS.failed, HEAD, TREE, NOW), "moved"));
  test("a failed record under the inputs of now is failed", () => assert.equal(fullRunStanding({ ...RECORDS.failed, inputs: NOW }, HEAD, TREE, NOW), "failed"));
  test("a green record under other inputs stays green", () => assert.equal(fullRunStanding({ ...RECORDS.green, inputs: "inputs-then" }, HEAD, TREE, NOW), "green"));
});

describe("fullSuiteStage", () => {
  test("names the node whose evidence holds the full suite", () => {
    const graph = { nodes: [{ name: "intake", evidence: [] }, { name: "code-safety-net", evidence: ["checkpoint:docs", "tests:full"] }] };
    assert.equal(fullSuiteStage(graph), "code-safety-net");
  });
  test("a graph that runs no full suite (a spike) has none", () => {
    assert.equal(fullSuiteStage({ nodes: [{ name: "code-spike-unit", evidence: [] }] }), null);
  });
});

describe("lastTaskGreen", () => {
  test("a commit after the last task is not finished code", () => assert.equal(lastTaskGreen({ tasks: [task(RECORDS.green)] }, HEAD, [OLD]), false));
  test("a unit with no task is not finished code", () => assert.equal(lastTaskGreen({ tasks: [] }, HEAD, []), false));
  test("HEAD past the last task is not finished code", () => assert.equal(lastTaskGreen({ tasks: [{ ...task(RECORDS.green), headSha: OLD }] }, HEAD, []), false));
});

// Principle 4: the commit a unit that is not green is stacked on: its newest task whose full suite passed at its head, else
// the commit the unit opened on.
describe("lastGreenSha", () => {
  test("a later red task is passed over for the green one before it", () => assert.equal(lastGreenSha({ baseSha: OLD, tasks: [task(RECORDS.green), { ...task(RECORDS.failed), headSha: "e".repeat(40) }] }), HEAD));
  test("a unit with no green task is stacked on at its base", () => assert.equal(lastGreenSha({ baseSha: OLD, tasks: [] }), OLD));
});

// Progress rule 2: what is green is a fact of the tree, the newest commit of the branch where a recorded full suite stands
// green, never the last task pb ended: settling keeps it, and only commits past it are set aside.
describe("greenWorkAt", () => {
  const ORDERS_TASK = "1".repeat(40);
  const REWORK = "2".repeat(40);
  const RED = "3".repeat(40);
  const tree = (sha) => sha.replace(/./g, "f").slice(0, 39) + sha[0];
  const commits = (...shas) => shas.map((sha) => ({ sha, tree: tree(sha) }));
  const suite = (sha, passed) => ({ passed, head: sha, tree: tree(sha) });
  const orders = { baseSha: OLD, tasks: [{ title: "Add order totals", headSha: ORDERS_TASK, fullSuite: suite(ORDERS_TASK, true) }] };

  test("a rework whose task end was refused, its last commits green, keeps HEAD", () => assert.equal(greenWorkAt(orders, suite(REWORK, true), commits(REWORK, ORDERS_TASK)), REWORK));
  test("a red HEAD after a green commit goes back to the green one", () => assert.equal(greenWorkAt(orders, suite(RED, false), commits(RED, ORDERS_TASK)), ORDERS_TASK));
  test("a commit of exactly the tree a green suite ran on is green work", () => assert.equal(greenWorkAt(orders, { passed: true, head: RED, tree: tree(REWORK) }, commits(REWORK, ORDERS_TASK)), REWORK));
  test("a green suite on no commit of the branch is no green work", () => assert.equal(greenWorkAt({ tasks: [] }, suite(REWORK, true), commits(RED)), null));
  test("a task that ended with no green suite recorded is no green work", () => assert.equal(greenWorkAt({ tasks: [{ title: "Add order totals", headSha: ORDERS_TASK }] }), null));
  test("with no commits given, the heads the suites ran at", () => assert.equal(greenWorkAt(orders, suite(RED, false)), ORDERS_TASK));

  // Live: orders, stacked on widget, merged widget's new tip in, mended the conflicts, then committed a red fix. Taking the
  // base in is not the unit's work: settling never rolls back under the merge that holds the base, nor under its mend. The
  // commits are those that hold the base (log --ancestry-path from baseSha, newest first), with their parents.
  describe("the floor: the commit where the unit holds its base", () => {
    const [WIDGET, MERGE, MEND, FIX] = ["4", "5", "6", "7"].map((digit) => digit.repeat(40));
    const held = (...shas) => commits(...shas).map((commit) => ({ ...commit, parents: commit.sha === MERGE ? [ORDERS_TASK, WIDGET] : ["0".repeat(40)], mend: commit.sha === MEND }));

    test("green, base merge, mend, red fix: keeps the merge and the mend, drops only the fix", () => assert.equal(greenWorkAt(orders, suite(FIX, false), held(FIX, MEND, MERGE)), MEND));
    test("a green commit after the merge is kept up to", () => assert.equal(greenWorkAt(orders, suite(REWORK, true), held(FIX, REWORK, MEND, MERGE)), REWORK));
    test("a merge with no mend and nothing green above it keeps the merge", () => assert.equal(greenWorkAt(orders, suite(FIX, false), held(FIX, MERGE)), MERGE));
    test("no base merge: the newest green commit, as before", () => assert.equal(greenWorkAt(orders, suite(RED, false), held(RED, ORDERS_TASK)), ORDERS_TASK));
  });
});
