// The pure planning of pb publish: publishSteps(facts) and its helpers, with no git, gh or files.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { newTaskRecord } from "../../shared-node/unit.mjs";
import { NO_COMMITS_REASON, rewrittenBranch, isSpikeTask, PR_URL, branchShapeProblem, evidenceRefusals, foreignPrReason, prCreateArgv, publishSteps, pushArgv, targetBranch, unitHasLensRecords, unitRefPrefix } from "../../shared-node/publish.mjs";

const HEAD = "a".repeat(40);
const OLD = "b".repeat(40);
const task = (over = {}) => ({ title: "Task A", stages: ["code-safety-net"], gateSources: {}, blocking: [], fullSuite: { passed: true, head: HEAD }, ...over });

// Facts under which a publish goes through; over replaces fields.
const facts = (over = {}) => ({
  unit: { branch: "feat/x", tasks: [task()], commits: [HEAD] },
  runStop: null, publishMode: undefined, coordination: "Merge after #2.", commits: [HEAD], taskRunOpen: false, changedConfigs: [], approval: "human", voidReason: null, lint: { status: "ok", ok: true, failures: [] },
  safetyNets: ["code-safety-net"], planBoxes: null, planProblem: null, head: HEAD, dirty: [],
  branchProblem: null, branchIsProtected: false, currentBranch: "feat/x", branchTip: HEAD, remoteSha: null,
  ...over,
});

const stepNames = (plan) => plan.steps.map((step) => step.do);

describe("publishSteps: a publish", () => {
  test("For a publishable fact set, the step list has a comment step after open-pr and before plan-line and close, in that order", () => {
    const plan = publishSteps(facts());

    assert.deepEqual(plan.refusals, []);
    assert.deepEqual(stepNames(plan), ["push", "set-upstream", "open-pr", "comment", "plan-line", "delete-refs", "close"]);
    assert.deepEqual(plan.steps[0], { do: "push", sha: HEAD, branch: "feat/x" }, "the push is of the approved SHA");
    assert.equal(plan.steps.at(-1).result, "published");
  });

  test("skips the push only when the remote is at the approved SHA", () => {
    assert.deepEqual(stepNames(publishSteps(facts({ remoteSha: HEAD }))).slice(0, 2), ["set-upstream", "open-pr"], "remote at HEAD: no push");
    assert.equal(stepNames(publishSteps(facts({ remoteSha: OLD })))[0], "push", "remote elsewhere: push");
  });

  test("a retry with a recorded url carries it to open-pr, which verifies it", () => {
    const plan = publishSteps(facts({ coordination: "Merge after #2.", unit: { ...facts().unit, pr: { url: "https://github.com/o/r/pull/3" } } }));

    assert.equal(plan.steps.find((step) => step.do === "open-pr").recordedUrl, "https://github.com/o/r/pull/3");
  });

  test("deletes only the refs under the unit's own prefix", () => {
    const plan = publishSteps(facts());

    assert.equal(plan.steps.find((step) => step.do === "delete-refs").prefix, "refs/pairingbuddy/feat/x/");
    assert.equal(unitRefPrefix("feat/x"), "refs/pairingbuddy/feat/x/");
  });

  test("stop is reported before anything else, and alone", () => {
    const plan = publishSteps(facts({ runStop: { reason: "the build keeps failing" }, dirty: ["a.txt"], commits: [] }));

    assert.deepEqual(plan.refusals, ["the run stopped: the build keeps failing"]);
    assert.deepEqual(plan.steps, []);
  });

  test("reports every refusal, the evidence and the branch together", () => {
    const plan = publishSteps(facts({ dirty: ["a.txt"], currentBranch: "other", branchTip: OLD }));

    assert.equal(plan.refusals.length, 3);
    assert.match(plan.refusals.join("|"), /uncommitted files: a\.txt/);
    assert.match(plan.refusals.join("|"), /checked-out branch is other, not the unit branch feat\/x/);
    assert.match(plan.refusals.join("|"), /feat\/x is at bbbbbbb but HEAD is aaaaaaa/);
    assert.deepEqual(plan.steps, []);
  });

  test("refuses an unusable or protected branch", () => {
    assert.match(publishSteps(facts({ branchProblem: "the unit branch is bad" })).refusals.join(), /the unit branch is bad/);
    assert.match(publishSteps(facts({ branchIsProtected: true })).refusals.join(), /feat\/x is protected/);
  });
});

describe("publishSteps: closing in place", () => {
  test("no commits closes as skip when no task run is open and the configs stand", () => {
    const plan = publishSteps(facts({ commits: [] }));

    assert.deepEqual(plan.steps, [{ do: "close", result: "skip", reason: NO_COMMITS_REASON }]);
  });

  test("no commits refuses with a task run open or a config changed", () => {
    assert.match(publishSteps(facts({ commits: [], taskRunOpen: true })).refusals.join(), /task run is open/);
    assert.match(publishSteps(facts({ commits: [], changedConfigs: ["git-config.json"] })).refusals.join(), /git-config\.json/);
  });

  test("publish none closes as local only with a fresh human approval and unchanged configs", () => {
    const ok = publishSteps(facts({ publishMode: "none" }));
    assert.deepEqual(stepNames(ok), ["close"]);
    assert.equal(ok.steps[0].result, "local");

    assert.match(publishSteps(facts({ publishMode: "none", approval: "none" })).refusals.join(), /no approval/);
    assert.match(publishSteps(facts({ publishMode: "none", voidReason: "the G:publish approval no longer holds: HEAD moved" })).refusals.join(), /HEAD moved/);
    assert.match(publishSteps(facts({ publishMode: "none", changedConfigs: ["test-config.json"] })).refusals.join(), /test-config\.json/);
  });
});

describe("evidence reasons", () => {
  test("an approval is told apart: none and keep local each have their own reason", () => {
    const reasons = ["none", "keep-local"].map((approval) => evidenceRefusals(facts({ approval })).join());

    assert.match(reasons[0], /no approval; run pb gate eval/);
    assert.match(reasons[1], /answered keep local/);
  });

  test("a stale approval is reported by its own reason and not also as missing", () => {
    const reasons = evidenceRefusals(facts({ approval: "human", voidReason: "the G:publish approval no longer holds: the PR title changed" }));

    assert.deepEqual(reasons, ["the G:publish approval no longer holds: the PR title changed"]);
  });

  test("a full-suite result with no head is not 'passed at null', and an empty unit is not asked for one", () => {
    const noHead = evidenceRefusals(facts({ unit: { ...facts().unit, tasks: [task({ fullSuite: { passed: true, head: null } })] } })).join();

    assert.match(noHead, /no full-suite result at HEAD/);
    assert.doesNotMatch(noHead, /null/);
    assert.doesNotMatch(evidenceRefusals(facts({ unit: { ...facts().unit, tasks: [] }, planBoxes: [] })).join(), /full-suite/);
  });

  test("publish-evidence-exempts-human-boxes: a [HUMAN] plan box needs no task record, an agent box without one still refuses", () => {
    const built = { ...facts().unit, tasks: [task({ title: "Build it" })] };

    const humanOnly = evidenceRefusals(facts({ unit: built, planBoxes: ["Build it", "Task 2: [HUMAN] Sign it", "[HUMAN] Sign it too"] }));
    const agentMissing = evidenceRefusals(facts({ unit: built, planBoxes: ["Build it", "Wire it", "[HUMAN] Sign it"] }));

    assert.deepEqual(humanOnly, [], "a bare or numbered [HUMAN] box is not asked for a record");
    assert.equal(agentMissing.length, 1, "the agent box without a record is refused");
    assert.match(agentMissing[0], /no task record: Wire it$/, "the refusal names only the agent box");
  });

  test("publish-evidence-takes-a-hand-done-box: a box the human recorded with pb human task done needs no task record", () => {
    const built = { ...facts().unit, tasks: [task({ title: "Build it" })] };

    const refusals = evidenceRefusals(facts({ unit: built, planBoxes: ["Build it", "Wire it"], planHandDone: ["Wire it"] }));

    assert.deepEqual(refusals, [], "the hand-done box is not asked for a record");
  });

  test("publish-auto-refuses-a-hand-resolved-base-merge: only the human's approval publishes what was resolved by hand", () => {
    const unit = { ...facts().unit, tasks: [task({ lenses: { "safety-net": { code: {} } } })], baseMerges: [{ sha: HEAD, resolved: ["a.mjs"] }, { sha: OLD, resolved: [] }] };
    const clean = { ...unit, baseMerges: [{ sha: OLD, resolved: [] }] };

    const auto = evidenceRefusals(facts({ unit, approval: "auto" }));

    assert.equal(auto.length, 1, `one refusal under auto: ${auto}`);
    assert.match(auto[0], /resolved by hand in a merge of the base, which pb never reviewed: a\.mjs\. The human approves with pb human approve G:publish/);
    assert.deepEqual(evidenceRefusals(facts({ unit, approval: "human" })), []);
    assert.deepEqual(evidenceRefusals(facts({ unit: clean, approval: "auto" })), [], "a clean merge holds nothing a review missed");
  });

  test("publish-auto-refuses-hand-done-work: pb never reviewed a hand-done task, so only the human's approval publishes it", () => {
    const built = { ...facts().unit, tasks: [task({ title: "Build it", lenses: { "safety-net": { code: {} } } })] };
    const handDone = { unit: built, planBoxes: ["Build it", "Wire it"], planHandDone: ["Wire it"] };

    const auto = evidenceRefusals(facts({ ...handDone, approval: "auto" }));
    const human = evidenceRefusals(facts({ ...handDone, approval: "human" }));

    assert.equal(auto.length, 1, `one refusal under auto: ${auto}`);
    assert.match(auto[0], /done by hand and pb never reviewed them: Wire it/, "the refusal names the hand-done task");
    assert.match(auto[0], /pb human approve G:publish/, "the refusal says how the human approves");
    assert.deepEqual(human, [], "the human's own approval publishes it");
  });

  test("publish-all-human-unit-needs-a-record: a unit whose plan boxes are all [HUMAN] and that has no task records still refuses", () => {
    const refusals = evidenceRefusals(facts({ unit: { ...facts().unit, tasks: [] }, planBoxes: ["Task 1: [HUMAN] Sign it", "[HUMAN] Sign it too"] }));

    assert.deepEqual(refusals, ["the unit has no task records"], "a unit with nothing built by an agent has nothing to publish");
  });

  test("a plan that cannot be read is a refusal", () => {
    assert.match(evidenceRefusals(facts({ planProblem: "the plan p.md cannot be read: ENOENT" })).join(), /p\.md cannot be read/);
  });
});

describe("argv helpers", () => {
  test("pushArgv sends the SHA to an explicit ref after --, never forced", () => {
    assert.deepEqual(pushArgv("origin", HEAD, "feat/x"), ["push", "--", "origin", `${HEAD}:refs/heads/feat/x`]);
  });

  test("branchShapeProblem refuses flags, forced and split refspecs, and empty names", () => {
    for (const bad of ["--force", "--mirror", "-x", "+main", "+feat/x", "a:b", "feat/x:main", "feat/x:refs/pairingbuddy/a", "", undefined]) assert.notEqual(branchShapeProblem(bad), null, JSON.stringify(bad));
    assert.equal(branchShapeProblem("feat/x-1"), null);
  });

  test("foreignPrReason accepts only the unit branch into the target with a PR url", () => {
    const view = { url: "https://github.com/o/r/pull/7", headRefName: "feat/x", baseRefName: "main" };
    const unit = { branch: "feat/x", target: "main" };

    assert.equal(foreignPrReason(view, unit), null);
    assert.match(foreignPrReason({ ...view, headRefName: "y" }, unit), /from y/);
    assert.match(foreignPrReason({ ...view, baseRefName: "dev" }, unit), /into dev/);
    assert.match(foreignPrReason({ ...view, url: "http://x/pull/1" }, unit), /not a pull request URL/);
    assert.match(foreignPrReason(null, unit), /not a pull request URL/);
    assert.equal(PR_URL.test("https://github.com/o/r/pull/12"), true);
    assert.equal(PR_URL.test("https://github.com/o/r/pull/12\nrm -rf"), false);
  });
});

describe("publishSteps: the coordination comment", () => {
  test("With null coordination, the step list has no comment step", () => {
    const plan = publishSteps(facts({ coordination: null }));

    assert.deepEqual(stepNames(plan), ["push", "set-upstream", "open-pr", "plan-line", "delete-refs", "close"]);
  });

  test("With a recorded url and commented unset, the comment step is still planned (the partner of the commented: true case)", () => {
    const plan = publishSteps(facts({ coordination: "Merge after #2.", unit: { ...facts().unit, pr: { url: "https://github.com/o/r/pull/3" } } }));

    assert.deepEqual(stepNames(plan), ["push", "set-upstream", "open-pr", "comment", "plan-line", "delete-refs", "close"]);
  });

  test("A coordination text that is a note to pb or the human plans no comment step", () => {
    const plan = publishSteps(facts({ coordination: "The human approved this body, so it is kept verbatim." }));

    assert.deepEqual(stepNames(plan), ["push", "set-upstream", "open-pr", "plan-line", "delete-refs", "close"]);
  });

  test("An auto pass posts no comment: it holds the text back for the human, who alone can post it as themselves", () => {
    const plan = publishSteps(facts({ approval: "auto", unit: { ...facts().unit, tasks: [task({ lenses: { "safety-net": { code: {} } } })] } }));

    assert.deepEqual(stepNames(plan), ["push", "set-upstream", "open-pr", "hold-comment", "plan-line", "delete-refs", "close"]);
    assert.equal(plan.steps.find(({ do: name }) => name === "hold-comment").text, "Merge after #2.");
  });

  test("When unit.pr records commented: true, publishSteps plans no comment step (open-pr, plan-line, delete-refs, close remain)", () => {
    const plan = publishSteps(facts({ unit: { ...facts().unit, pr: { url: "https://github.com/o/r/pull/3", commented: true } } }));

    assert.deepEqual(stepNames(plan), ["push", "set-upstream", "open-pr", "plan-line", "delete-refs", "close"]);
  });
});

// Scenario: publish-rebase-suite-evidence. staleFullSuite treats unit.rebaseSuite at exactly HEAD as the full-suite evidence.
describe("publish-rebase-suite-evidence", () => {
  test("rebase-suite-at-head-stands-in-for-last-task", () => {
    const OTHER = "c".repeat(40);
    const factsWith = (rebaseSuite) => facts({ unit: { ...facts().unit, rebaseSuite, tasks: [task({ fullSuite: { passed: true, head: OLD } })] } });

    const passedAtHead = evidenceRefusals(factsWith({ passed: true, head: HEAD })).join("\n");
    const failedAtHead = evidenceRefusals(factsWith({ passed: false, head: HEAD })).join("\n");
    const atOtherHead = evidenceRefusals(factsWith({ passed: true, head: OTHER })).join("\n");

    assert.doesNotMatch(passedAtHead, /full.suite/i, "a passed rebaseSuite at HEAD gives no full-suite refusal");
    assert.match(failedAtHead, /full suite failed at/, "a failed rebaseSuite at HEAD says the full suite failed at HEAD");
    assert.ok(failedAtHead.includes(HEAD.slice(0, 7)), "the refusal names HEAD");
    assert.ok(failedAtHead.includes("after the rebase"), "the refusal says it was after the rebase");
    assert.ok(atOtherHead.includes(OTHER.slice(0, 7)) && atOtherHead.includes(`HEAD is ${HEAD.slice(0, 7)}`), "a rebaseSuite at another head is the newest result, named with HEAD");
  });
});

// Scenario: unticked-plan-box-blocks-publish. A unit with an unticked [HUMAN] box is not done.
describe("unticked-plan-box-blocks-publish", () => {
  test("publish-steps-refuses-unticked-human-box", () => {
    const unticked = "Task 2: [HUMAN] Check the fix by hand";

    const plan = publishSteps(facts({ planUnticked: [unticked] }));

    assert.deepEqual(plan.steps, [], "an unticked [HUMAN] box plans no steps");
    assert.match(plan.refusals.join("\n"), /Task 2: \[HUMAN\] Check the fix by hand/, "the refusal names the unticked task");
    assert.match(plan.refusals.join("\n"), /ticked by the human/, "the refusal says a [HUMAN] task is ticked by the human once done");
  });
});

describe("publish-spike-and-full-suite", () => {
  const SPIKE_STAGES = ["intake", "code-spike-unit", "code-spike-document"];

  test("spike-task-needs-no-safety-net: a spike task in the unit is not asked for a safety-net review, a code task still is", () => {
    const spike = task({ title: "Spike", taskType: "spike", stages: SPIKE_STAGES, fullSuite: null });
    const code = task({ title: "Task B", taskType: "bug_fix" });

    assert.deepEqual(evidenceRefusals(facts({ unit: { ...facts().unit, tasks: [spike, code] } })), []);
    const unreviewed = task({ title: "Task C", taskType: "bug_fix", stages: ["intake", "code-tdd"] });
    assert.match(evidenceRefusals(facts({ unit: { ...facts().unit, tasks: [spike, unreviewed] } })).join(), /did not finish for Task C$/);
  });

  test("auto-approval-skips-spike-lens-record: the auto policy's lens-record check asks only the code tasks", () => {
    const spike = task({ title: "Spike", taskType: "spike", stages: SPIKE_STAGES, fullSuite: null });
    const code = task({ title: "Task B", taskType: "bug_fix", lenses: { "safety-net": { a: {} } } });

    assert.deepEqual(evidenceRefusals(facts({ approval: "auto", unit: { ...facts().unit, tasks: [spike, code] } })), []);
  });

  test("auto-gate-lens-rule-skips-spikes: the auto pass at G:publish asks the lens record of the code tasks only, and still none of an empty unit", () => {
    const spike = task({ title: "Spike", taskType: "spike", stages: SPIKE_STAGES, fullSuite: null });
    const code = task({ title: "Task B", taskType: "bug_fix", lenses: { "safety-net": { a: {} } } });

    assert.equal(unitHasLensRecords({ tasks: [spike, code] }), true);
    assert.equal(unitHasLensRecords({ tasks: [spike, task({ title: "Task C", taskType: "bug_fix" })] }), false);
    assert.equal(unitHasLensRecords({ tasks: [] }), false);
  });

  test("task-record-keeps-type: a finished task's record says its task type, which publish tells a spike by", () => {
    const ledger = { task: "Spike", taskType: "spike", plan: null, gates: {}, stages: SPIKE_STAGES.map((name) => ({ name, attempt: 1 })), lenses: {}, tests: {} };

    const record = newTaskRecord({ ledger, headSha: HEAD, lessons: [] });

    assert.equal(record.taskType, "spike");
    assert.equal(isSpikeTask(record), true);
  });

  test("run-suite-at-head-counts: a full suite that passed at HEAD in the publish run stands in for a stale task suite", () => {
    const stale = { ...facts().unit, tasks: [task({ fullSuite: { passed: true, head: OLD } })] };

    assert.match(evidenceRefusals(facts({ unit: stale })).join(), /passed at bbbbbbb but HEAD is aaaaaaa/);
    assert.deepEqual(evidenceRefusals(facts({ unit: stale, runSuite: { passed: true, head: HEAD } })), []);
    assert.match(evidenceRefusals(facts({ unit: stale, runSuite: { passed: false, head: HEAD } })).join(), /failed at HEAD aaaaaaa/);
  });

  test("same-tree-suite-counts: a suite at a commit whose tree is HEAD's tree (messages rewritten) counts, another tree does not", () => {
    const TREE = "d".repeat(40);
    const rewritten = { ...facts().unit, tasks: [task({ fullSuite: { passed: true, head: OLD } })] };

    assert.deepEqual(evidenceRefusals(facts({ unit: rewritten, headTree: TREE, suiteTrees: { [OLD]: TREE } })), []);
    assert.match(evidenceRefusals(facts({ unit: rewritten, headTree: TREE, suiteTrees: { [OLD]: "e".repeat(40) } })).join(), /HEAD is aaaaaaa/);
    assert.match(evidenceRefusals(facts({ unit: rewritten, headTree: TREE, suiteTrees: { [OLD]: null } })).join(), /HEAD is aaaaaaa/);
  });

  test("changed-config-names-the-way-through: the refusal for a config changed since the unit opened says how pb records a wanted change", () => {
    const reason = evidenceRefusals(facts({ changedConfigs: ["git-config.json"] })).join();

    assert.match(reason, /git-config\.json/);
    assert.match(reason, /pb config propose/);
    assert.match(reason, /pb human config apply/);
  });
});

// A fix unit whose branch was only rebased onto its moved base (pb unit fix, then pb unit status): no task commits, yet
// the rewritten branch must reach its PR. Only a human's approval sends it, leased on the PR head pb rebased from.
describe("publishSteps: a pure rebase of a published branch", () => {
  const BEFORE = "c".repeat(40);
  const rebasedUnit = { branch: "feat/x", tasks: [], commits: [], fixOf: "https://github.com/o/r/pull/3", pr: { url: "https://github.com/o/r/pull/3" }, rebased: { onto: "main", parentFrom: "d".repeat(40), parentTo: "e".repeat(40), headBefore: BEFORE }, rebaseSuite: { passed: true, head: HEAD } };
  const rebaseFacts = (over = {}) => facts({ unit: rebasedUnit, commits: [], coordination: null, lint: null, remoteSha: BEFORE, approvedHead: HEAD, ...over });

  test("pushes HEAD with a lease on the PR head it was rebased from, then closes as published", () => {
    const plan = publishSteps(rebaseFacts());

    assert.deepEqual(plan.refusals, []);
    assert.deepEqual(stepNames(plan), ["push", "delete-refs", "close"]);
    assert.deepEqual(plan.steps[0], { do: "push", sha: HEAD, branch: "feat/x", leaseFrom: BEFORE });
    assert.equal(plan.steps.at(-1).result, "published");
  });

  test("an auto pass is not enough: the rewrite waits for a human", () => {
    assert.match(publishSteps(rebaseFacts({ approval: "auto" })).refusals.join("; "), /only with a human's approval/);
  });

  test("a remote that moved since the rebase is refused, so nothing pushed since is lost", () => {
    const plan = publishSteps(rebaseFacts({ remoteSha: OLD }));

    assert.match(plan.refusals.join("; "), /someone pushed since/);
    assert.deepEqual(plan.steps, []);
  });

  test("no full suite at HEAD after the rebase is refused", () => {
    assert.match(publishSteps(rebaseFacts({ unit: { ...rebasedUnit, rebaseSuite: { passed: true, head: OLD } } })).refusals.join("; "), /no full suite passed at HEAD/);
  });

  test("an approval of another HEAD does not send this one", () => {
    assert.match(publishSteps(rebaseFacts({ approvedHead: OLD })).refusals.join("; "), /HEAD moved since the approval/);
  });

  test("a rebased fix unit with task commits of its own pushes with the same lease", () => {
    const plan = publishSteps(facts({ unit: { ...rebasedUnit, tasks: [task()], commits: [HEAD] }, remoteSha: BEFORE }));

    assert.deepEqual(plan.refusals, []);
    assert.deepEqual(plan.steps[0], { do: "push", sha: HEAD, branch: "feat/x", leaseFrom: BEFORE });
  });

  test("G:publish names a rewritten published branch as a reason to ask a human, under any policy", () => {
    assert.match(rewrittenBranch(rebasedUnit), /feat\/x was rebased onto main.*force-push/);
    assert.equal(rewrittenBranch({ branch: "feat/x", tasks: [], commits: [] }), null);
  });
});


// The rule cases publish.test.mjs used to run through the CLI over a real repo, one per refusal. The CLI keeps one wiring
// test per refusal family (publish.test.mjs: the dirty tree, the stale suite sent back, the approval bound to HEAD, a stop).
describe("publish-evidence-refusals (the rules, with no repo)", () => {
  test("refuses-unit-without-task-records-when-no-plan", () => {
    const reasons = evidenceRefusals(facts({ unit: { ...facts().unit, tasks: [] }, planBoxes: null }));

    assert.ok(reasons.includes("the unit has no task records"), reasons.join("|"));
  });

  test("refuses-task-without-safety-net-finished", () => {
    const unit = { ...facts().unit, tasks: [task(), task({ title: "Task B", stages: ["code-config"] })] };

    const reasons = evidenceRefusals(facts({ unit }));

    assert.deepEqual(reasons, ["code-safety-net did not finish for Task B"]);
  });

  test("refuses-task-with-invalid-gate-source", () => {
    const unit = { ...facts().unit, tasks: [task({ gateSources: { "G:task-end": "auto", "G:tests": "whatever" } })] };

    const reasons = evidenceRefusals(facts({ unit }));

    assert.deepEqual(reasons, ['invalid gate sources: G:tests from Task A has source "whatever"']);
  });

  test("refuses-last-task-full-suite-missing-or-red: missing is sent back to the draft once, then the human's; red is the code's", () => {
    const missing = { ...facts().unit, tasks: [task({ fullSuite: undefined })] };
    const red = { ...facts().unit, tasks: [task({ fullSuite: { passed: false, head: HEAD } })] };

    const [sentBack] = evidenceRefusals(facts({ unit: missing, suiteSendBack: true }));
    const [human] = evidenceRefusals(facts({ unit: missing }));
    const [failed] = evidenceRefusals(facts({ unit: red }));

    assert.match(sentBack, /no full-suite result at HEAD.*sent back to the "write the pull request" step/);
    assert.doesNotMatch(sentBack, /pb test --full/, "the session needs no human for the first rerun");
    assert.match(human, /no full-suite result at HEAD.*pb test --full/);
    assert.match(failed, /full suite failed at HEAD aaaaaaa; a new task of the unit fixes the code.*pb test --full/);
  });

  test("refuses-full-suite-head-not-current: the refusal names the recorded SHA and the current HEAD", () => {
    const unit = { ...facts().unit, tasks: [task({ fullSuite: { passed: true, head: OLD } })] };

    const [reason] = evidenceRefusals(facts({ unit }));

    assert.match(reason, /passed at bbbbbbb but HEAD is aaaaaaa/);
  });

  test("refuses-open-blocking-finding", () => {
    const unit = { ...facts().unit, tasks: [task({ blocking: ["unescaped-sql-in-export"] })] };

    assert.deepEqual(evidenceRefusals(facts({ unit })), ["blocking findings are open: unescaped-sql-in-export"]);
  });

  test("refuses-after-stop: the stop reason is quoted, alone", () => {
    const plan = publishSteps(facts({ runStop: { reason: "the build keeps failing on CI parity" } }));

    assert.deepEqual(plan.refusals, ["the run stopped: the build keeps failing on CI parity"]);
  });
});

describe("publish-target-base and labels (the rules, with no repo)", () => {
  test("targets-unit-base-when-unset, and the configured base when set", () => {
    assert.equal(targetBranch({ pr: { base_branch: null } }, { base: "main" }), "main");
    assert.equal(targetBranch({}, { base: "main" }), "main");
    assert.equal(targetBranch({ pr: { base_branch: "integration" } }, { base: "main" }), "integration");
  });

  test("labels-passed-through-unchanged: each label verbatim, in order; none, no --label", () => {
    const argv = (labels) => prCreateArgv({ title: "t", bodyFile: "b", base: "main", branch: "feat/x", labels, policyMode: "default" });

    assert.deepEqual(argv(["Needs Review", "area:cli", "z"]).slice(-6), ["--label", "Needs Review", "--label", "area:cli", "--label", "z"]);
    assert.equal(argv([]).includes("--label"), false);
  });

  test("ready-pr-without-draft-flag-when-policy-not-auto, --draft under auto", () => {
    const argv = (policyMode) => prCreateArgv({ title: "t", bodyFile: "b", base: "main", branch: "feat/x", policyMode });

    assert.equal(argv("default").includes("--draft"), false);
    assert.equal(argv("auto").filter((arg) => arg === "--draft").length, 1);
  });
});
