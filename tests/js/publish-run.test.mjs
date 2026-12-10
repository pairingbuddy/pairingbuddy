// Publish run, CLI side: pb run open --kind publish, pb status --action on a publish run, keep local ending the run,
// pb task end refusing inside it, and pb publish closing it. The unit is opened by the real pb unit open and the publish
// run is reached through the real pr-draft stage path (publishRun in publishable-unit-fixture says how); only the task
// record pb task end would append is seeded.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { updateLedger, validateLedger } from "../../shared-node/ledger.mjs";
import { readRun } from "../../shared-node/next-action.mjs";
import { pbCommand } from "../../shared-node/verbs.mjs";
import { makeRepo, pb, pbWithEnv, pushFromSecondClone, ROOT } from "./cli-repo-fixture.mjs";
import { FAKE_PR_URL, installGhShim, viewEnv } from "./gh-shim-fixture.mjs";
import { REFUSED, evalGate, git, gitConfigPath, keepLocalThroughTap, readUnitRecord, unitFile } from "./publish-fixture.mjs";
import {
  CONTEXT, TASK, changeLedger, changeUnit, endedTaskUnit, ledgerFile, localRefs, makePrivateRefs, openRun, privateRefsOf, publishRun, publishUnit,
  publishableUnit, remoteRef, runDirOf, statusAction, taskDirOf, writeTaskJson,
} from "./publishable-unit-fixture.mjs";
import { recordedAnswer, runTap, sha256 } from "./tap-fixture.mjs";

const NO_RUN = /no run here/;

const readText = (path) => readFileSync(path, "utf8");

const openPublishRun = (repo) => openRun(repo, "publish");
const openCodeRun = (repo) => openRun(repo, "code");

// A repo with no unit at all, on a branch that is not protected, so run open reaches its own checks.
const repoWithoutUnit = () => makeRepo({ openTask: false });

// The refusal as a deliberate one: exit 1, stderr matching, no catch-all text and no stack trace.
function assertRefused(result, pattern) {
  assert.equal(result.code, REFUSED, `a refusal exits 1, stdout ${result.stdout}, stderr ${result.stderr}`);
  assert.match(result.stderr, pattern);
  assert.doesNotMatch(result.stderr, /unexpected failure/, "a deliberate refusal");
  assert.doesNotMatch(result.stderr, /\n\s+at\s|node:internal/, "no stack trace");
}

describe("publish-run-open-happy-path", () => {
  test("opens-publish-ledger", () => {
    const repo = endedTaskUnit();

    const result = pb(repo, "run", "open", "--kind", "publish");

    assert.equal(result.code, 0, `run open --kind publish: ${result.stderr}`);
    const printed = JSON.parse(result.stdout);
    assert.equal(printed.ok, true);
    assert.equal(printed.kind, "publish");
    assert.equal(printed.branch, git(repo, "rev-parse", "--abbrev-ref", "HEAD"));
    assert.equal(printed.runDir, taskDirOf(repo));
    assert.ok(existsSync(join(taskDirOf(repo), "artifacts")), "artifacts/ exists");
    const ledger = repo.ledger();
    assert.equal(validateLedger(ledger).valid, true, "the ledger validates");
    assert.equal(ledger.kind, "publish");
    assert.equal(ledger.taskType, "publish");
    assert.equal(ledger.stage.name, "");
    assert.deepEqual([ledger.stages, ledger.gates, ledger.commits], [[], {}, []]);
    assert.equal(ledger.stop, null);
    assert.equal(ledger.needsHuman, null);
    assert.ok(typeof ledger.runId === "string" && ledger.runId !== "", "a runId");
  });

  test("classification-is-not-read", () => {
    const repo = endedTaskUnit();
    writeFileSync(join(repo.dir, ".pairingbuddy", "task-classification.json"), JSON.stringify({ task_type: "new_feature", rationale: "test" }));

    const result = pb(repo, "run", "open", "--kind", "publish");

    assert.equal(result.code, 0, `a runner without selector_template is no bar: ${result.stderr}`);
    assert.equal(repo.ledger().taskType, "publish", "never the classified type");
  });

  test("stores-task-and-hashes", () => {
    const repo = endedTaskUnit();

    openPublishRun(repo);

    const ledger = repo.ledger();
    assert.equal(ledger.task, `${TASK}\n\n${CONTEXT}`);
    assert.equal(ledger.configHash, sha256(readText(join(repo.dir, ".pairingbuddy", "test-config.json"))));
    assert.equal(ledger.gitConfigHash, sha256(readText(gitConfigPath(repo))));
  });

  // A plan's tasks leave no task.json, and the pr-draft start needs a task: the unit's own tasks are it.
  test("with no task.json, the publish run's task is the unit's tasks, so its next action names a whole start", () => {
    const repo = endedTaskUnit({ tasks: [{ title: "Task 3: Add the export button" }, { title: "Task 4: Export as CSV" }] });
    rmSync(join(repo.dir, ".pairingbuddy", "task.json"));

    openPublishRun(repo);

    const branch = git(repo, "rev-parse", "--abbrev-ref", "HEAD");
    assert.equal(repo.ledger().task, `Publish the unit on ${branch}: Task 3: Add the export button; Task 4: Export as CSV`);
    assert.doesNotMatch(readRun(ROOT, repo.dir).action, /stored no task/);
  });

  test("status-names-pr-draft-first", () => {
    const repo = endedTaskUnit();
    openPublishRun(repo);

    const status = pb(repo, "status");

    assert.equal(status.code, 0, status.stderr);
    assert.deepEqual(JSON.parse(status.stdout).next, { stage: "pr-draft", attempt: 1 });
  });
});

describe("publish-run-open-refuses-without-unit", () => {
  test("no-unit-refuses", () => {
    const repo = repoWithoutUnit();

    const result = pb(repo, "run", "open", "--kind", "publish");

    assertRefused(result, /no unit is open[^\n]*unit\.json/);
    assert.equal(existsSync(taskDirOf(repo)), false, "no run/task");
  });

  const unreadable = { "not JSON": "this is not json", "no tasks array": JSON.stringify({ branch: "feature" }) };
  for (const [name, text] of Object.entries(unreadable)) {
    test(`unreadable-unit-refuses: ${name}`, () => {
      const repo = repoWithoutUnit();
      writeFileSync(unitFile(repo), text);

      const result = pb(repo, "run", "open", "--kind", "publish");

      assertRefused(result, /unit\.json/);
      assert.equal(existsSync(taskDirOf(repo)), false, "no run/task");
    });
  }
});

describe("publish-run-open-refuses-unit-with-no-ended-task", () => {
  test("empty-tasks-refuses", () => {
    const repo = endedTaskUnit({ tasks: [] });
    const before = readText(unitFile(repo));

    const result = pb(repo, "run", "open", "--kind", "publish");

    assertRefused(result, /no ended task/);
    assert.match(result.stderr, /task end/, "it names pb task end");
    assert.equal(existsSync(taskDirOf(repo)), false, "no run/task");
    assert.equal(readText(unitFile(repo)), before, "unit.json is unchanged");
  });
});

describe("publish-run-open-refuses-a-partial-plan-unit", () => {
  const twoTaskPlan = "# Plan\n\n#### PR: Export\n\n- [ ] Task A\n- [ ] Task B\n";

  test("a plan unit with a task that has no record refuses, naming it", () => {
    const repo = endedTaskUnit({ tasks: [{ title: "Task A" }] });
    writeFileSync(join(repo.dir, ".pairingbuddy", "plan.md"), twoTaskPlan);
    changeUnit(repo, { plan: ".pairingbuddy/plan.md", unit: "Export" });
    const before = readText(unitFile(repo));

    const result = pb(repo, "run", "open", "--kind", "publish");

    assertRefused(result, /no task record: Task B[^\n]*no publish run was opened/);
    assert.match(result.stderr, /task end/, "it names pb task end");
    assert.doesNotMatch(result.stderr, /Task A/, "the ended task is not named");
    assert.equal(existsSync(taskDirOf(repo)), false, "no run/task");
    assert.equal(readText(unitFile(repo)), before, "unit.json is unchanged");
  });

  test("a plan unit whose tasks all have a record opens", () => {
    const repo = endedTaskUnit({ tasks: [{ title: "Task A" }, { title: "Task B" }] });
    writeFileSync(join(repo.dir, ".pairingbuddy", "plan.md"), twoTaskPlan);
    changeUnit(repo, { plan: ".pairingbuddy/plan.md", unit: "Export" });

    assert.equal(openPublishRun(repo).kind, "publish");
  });
});

describe("publish-run-open-refuses-open-task-run", () => {
  test("open-task-run-refuses", () => {
    const repo = endedTaskUnit();
    openCodeRun(repo);
    const [ledgerBefore, unitBefore] = [readText(ledgerFile(repo)), readText(unitFile(repo))];

    const result = pb(repo, "run", "open", "--kind", "publish");

    assertRefused(result, /already active[^\n]*no publish run was opened/);
    assert.match(result.stderr, /task end/, "it names pb task end");
    assert.equal(readText(ledgerFile(repo)), ledgerBefore, "the ledger is unchanged");
    assert.equal(readText(unitFile(repo)), unitBefore, "unit.json is unchanged");
  });

  test("stopped-task-run-refuses-with-its-reason", () => {
    const repo = endedTaskUnit();
    openCodeRun(repo);
    updateLedger(ledgerFile(repo), (ledger) => ({ ...ledger, stop: { code: "human-stopped", reason: "stopped by the human", seq: ledger.seq + 1 } }));
    const [ledgerBefore, unitBefore] = [readText(ledgerFile(repo)), readText(unitFile(repo))];

    const result = pb(repo, "run", "open", "--kind", "publish");

    assertRefused(result, /stopped by the human/);
    assert.doesNotMatch(result.stderr, /task run is still open/, "the stop's own refusal, not the publish-run one");
    assert.equal(readText(ledgerFile(repo)), ledgerBefore, "the ledger is unchanged");
    assert.equal(readText(unitFile(repo)), unitBefore, "unit.json is unchanged");
  });
});

describe("publish-run-open-one-refusal-per-state", () => {
  test("an open run refuses the same way whether or not its ledger reads", () => {
    const readable = endedTaskUnit();
    openCodeRun(readable);
    const unreadable = endedTaskUnit();
    openCodeRun(unreadable);
    writeFileSync(ledgerFile(unreadable), "not a ledger");

    const [a, b] = [readable, unreadable].map((repo) => pb(repo, "run", "open", "--kind", "publish"));

    assertRefused(a, /already active/);
    assertRefused(b, /already active/);
    const wording = (stderr) => stderr.replace(/at \S+/, "at DIR");
    assert.equal(wording(a.stderr), wording(b.stderr));
  });
});

describe("ledger-kind-and-task-type-agree", () => {
  test("a publish ledger with another task type, and another kind with taskType publish, are invalid", () => {
    const repo = endedTaskUnit();
    openPublishRun(repo);
    const ledger = JSON.parse(readText(ledgerFile(repo)));

    assert.equal(validateLedger(ledger).valid, true);
    assert.equal(validateLedger({ ...ledger, taskType: "new_feature" }).valid, false);
    assert.equal(validateLedger({ ...ledger, kind: "code" }).valid, false);
    assert.equal(validateLedger({ ...ledger, kind: "code", taskType: "new_feature" }).valid, true);
  });
});

describe("publish-run-open-refuses-second-publish-run", () => {
  test("second-publish-open-refuses", () => {
    const repo = endedTaskUnit();
    openPublishRun(repo);
    const before = readText(ledgerFile(repo));

    const result = pb(repo, "run", "open", "--kind", "publish");

    assertRefused(result, /already active[^\n]*no publish run was opened/);
    assert.match(result.stderr, /status --action/, "it names the way on");
    assert.equal(readText(ledgerFile(repo)), before, "the first publish ledger is unchanged");
  });

  test("code-open-refused-inside-publish-run", () => {
    const repo = endedTaskUnit();
    openPublishRun(repo);
    const before = readText(ledgerFile(repo));

    const result = pb(repo, "run", "open", "--kind", "code");

    assertRefused(result, /already active/);
    assert.doesNotMatch(result.stderr, /publish run/, "a code open says no more than the claim");
    assert.equal(readText(ledgerFile(repo)), before, "the publish ledger is unchanged");
  });
});

describe("publish-run-action-walks-pr-draft-then-gate", () => {
  test("action-starts-pr-draft", () => {
    const repo = endedTaskUnit();
    openPublishRun(repo);

    const action = statusAction(repo);

    assert.match(action, /Start the workflow pairingbuddy:pr-draft by name/);
    const args = JSON.parse(/with the args (\{.*\})\./.exec(action)[1]);
    // The unit has a real worktree, so the workflow is told where it works and where the run's state is, as for any unit.
    assert.deepEqual(args, { attempt: 1, pluginRoot: ROOT, root: repo.dir, worktree: repo.dir, task: { description: `${TASK}\n\n${CONTEXT}` } });
  });

  test("action-says-gate-eval-after-draft", () => {
    const { repo } = publishRun({ approve: false });

    const action = statusAction(repo);

    assert.match(action, /Gate G:publish is due/);
    assert.ok(action.includes(pbCommand("gate eval")), "it names pb gate eval");
  });

  test("action-holds-on-needs-human", () => {
    const { repo } = publishRun({ approve: false });
    evalGate(repo);

    const action = statusAction(repo);

    assert.match(action, /The run is waiting for your OK to publish/);
    assert.match(action, /human approve G:publish/, "it shows the human command");
    assert.equal(action.includes(pbCommand("publish")), false, "it does not name pb publish");
    assert.equal(action.includes(pbCommand("task end")), false, "it does not name pb task end");
  });
});

describe("publish-run-action-names-pb-publish-when-approved", () => {
  test("approved-action-is-pb-publish", () => {
    const { repo } = publishRun();

    const action = statusAction(repo);

    assert.ok(action.includes(pbCommand("publish")), `the action names pb publish: ${action}`);
    assert.equal(action.includes("task end"), false, "the action does not name task end");
  });

  test("a keep-local answer is not read as an approval", () => {
    const { repo } = publishRun({ approve: false });
    changeLedger(repo, (ledger) => ({ gates: { ...ledger.gates, "G:publish": { source: "human", answer: "keep-local" } } }));

    const action = statusAction(repo);

    assert.match(action, /keep local/);
    assert.ok(action.includes(pbCommand("publish")), `it names pb publish to finish closing: ${action}`);
    assert.equal(action.includes("approved"), false, "it does not say approved");
  });

  test("an auto record at G:publish is not an approval either: the gate is due", () => {
    const { repo } = publishRun({ approve: false });
    changeLedger(repo, (ledger) => ({ gates: { ...ledger.gates, "G:publish": { source: "auto" } } }));

    const action = statusAction(repo);

    assert.ok(action.includes(pbCommand("gate eval")), `the gate is due: ${action}`);
    assert.equal(action.includes(`${pbCommand("publish")}.`), false, "it does not name pb publish");
  });

  test("regression-guard-code-run-still-says-task-end", () => {
    const repo = makeRepo({
      ledger: {
        taskType: "config_change",
        stage: { name: "code-safety-net", status: "done", runId: "r1", attempt: 1 },
        stages: [{ name: "code-config", status: "done" }, { name: "code-safety-net", status: "done" }],
        gates: { "G:task-end": { source: "auto" } },
      },
    });

    const action = statusAction(repo);

    assert.ok(action.includes(pbCommand("task end")), `a code run still ends with task end: ${action}`);
  });
});

describe("refresh-run-action-names-pr-refresh", () => {
  const refreshPublishRun = (answer) => {
    const { repo } = publishRun({ approve: false });
    changeLedger(repo, (ledger) => ({ kind: "refresh", taskType: "refresh", gates: { ...ledger.gates, "G:publish": answer } }));
    return repo;
  };

  test("approved-refresh-action-is-pr-refresh", () => {
    const repo = refreshPublishRun({ source: "human", answer: "approve" });

    const action = statusAction(repo);

    assert.ok(action.includes(pbCommand("pr refresh")), `the action names pb pr refresh: ${action}`);
    assert.equal(action.includes(pbCommand("publish")), false, `it does not name pb publish: ${action}`);
  });

  test("keep-local-refresh-action-is-pr-refresh", () => {
    const repo = refreshPublishRun({ source: "human", answer: "keep-local" });

    const action = statusAction(repo);

    assert.ok(action.includes(pbCommand("pr refresh")), `the action names pb pr refresh: ${action}`);
    assert.equal(action.includes(pbCommand("publish")), false, `it does not name pb publish: ${action}`);
    assert.match(action, /left unchanged/, `the action says the PR is left unchanged: ${action}`);
  });
});

describe("keep-local-ends-publish-run", () => {
  test("keep-local-removes-run-task", () => {
    const unit = publishRun({ approve: false, commits: 2 });
    const { repo, branch } = unit;
    makePrivateRefs(repo, branch);
    const refsBefore = localRefs(repo).sort();
    const tip = git(repo, "rev-parse", "HEAD");
    const { baseSha } = readUnitRecord(repo);
    const commits = git(repo, "rev-list", "--reverse", `${baseSha}..HEAD`);

    const gh = keepLocalThroughTap(repo);

    // The unit's worktree went with its run/, so nothing of the run is left in the checkout the repo reads from now.
    assert.equal(existsSync(runDirOf(repo)), false, "the unit's run/ went with its worktree");
    assert.equal(existsSync(taskDirOf(repo)), false, "run/task is gone");
    assert.equal(git(repo, "rev-parse", branch), tip, "the branch tip is unchanged");
    assert.equal(git(repo, "rev-list", "--reverse", `${baseSha}..${branch}`), commits, "the commits are unchanged");
    assert.deepEqual(localRefs(repo).sort(), refsBefore, "the refs/pairingbuddy refs survive");
    assert.deepEqual(refsBefore, privateRefsOf(branch).sort(), "the unit's own refs were there to survive");
    assert.equal(remoteRef(repo, `refs/heads/${branch}`), null, "nothing was pushed");
    assert.deepEqual(gh.calls(), [], "gh was not called");
  });

  test("keep-local-keeps-the-publish-run-for-the-report", () => {
    const unit = publishRun({ approve: false });
    const { runId } = JSON.parse(readText(ledgerFile(unit.repo)));
    const { branch, baseSha } = readUnitRecord(unit.repo);

    keepLocalThroughTap(unit.repo);

    const kept = join(unit.repo.dir, ".pairingbuddy", "reports", "runs", runId);
    assert.equal(JSON.parse(readText(join(kept, "ledger.json"))).kind, "publish", "the ended publish run's ledger is kept");
    assert.equal(JSON.parse(readText(join(kept, "kept.json"))).unit, `${branch} ${baseSha}`, "it names its unit");
  });

  test("next-code-not-blocked-after-keep-local", () => {
    const { repo } = publishRun({ approve: false });

    keepLocalThroughTap(repo);

    const status = pb(repo, "status");
    assert.equal(status.code, REFUSED);
    assert.match(status.stderr, NO_RUN);
    assert.equal(readRun(ROOT, repo.dir).action, null, "the Stop hook has no action to tell");
  });
});

describe("task-end-refuses-publish-run", () => {
  test("task-end-refused-in-publish-run", () => {
    const { repo } = publishRun();
    const unitBefore = readText(unitFile(repo));

    const result = pb(repo, "task", "end");

    assertRefused(result, /publish run/);
    assert.ok(result.stderr.includes(pbCommand("publish")), `it names pb publish: ${result.stderr}`);
    assert.equal(existsSync(ledgerFile(repo)), true, "run/task/ledger.json stays");
    assert.equal(readText(unitFile(repo)), unitBefore, "unit.json's tasks are unchanged");
  });
});

describe("pb-publish-uses-and-closes-publish-run", () => {
  test("no-run-refuses", () => {
    const repo = endedTaskUnit();
    const gh = installGhShim();

    const result = pbWithEnv(repo, gh.env({ PAIRINGBUDDY_GATE_POLICY: undefined }), "publish");

    assertRefused(result, NO_RUN);
    assert.deepEqual(gh.calls(), [], "no gh call");
  });

  // Everything pb publish asks for is in place and G:publish is approved; the one thing that differs from a publish run
  // is the run's kind, which is flipped by hand because no real path leaves a code run with an approved G:publish.
  test("refused-inside-an-open-code-run", () => {
    const unit = publishableUnit();
    changeLedger(unit.repo, () => ({ kind: "code", taskType: "new_feature" }));
    const [ledgerBefore, unitBefore] = [readText(ledgerFile(unit.repo)), readText(unitFile(unit.repo))];

    const { gh, result } = publishUnit(unit);

    assertRefused(result, /needs a publish run.*code run.*task end.*run open --kind publish/);
    assert.deepEqual(gh.calls(), [], "no gh call");
    assert.equal(readText(ledgerFile(unit.repo)), ledgerBefore, "the code run is untouched");
    assert.equal(readText(unitFile(unit.repo)), unitBefore, "unit.json is unchanged");
  });

  test("published-removes-publish-run", () => {
    const unit = publishRun();

    const { result } = publishUnit(unit);

    assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
    const printed = JSON.parse(result.stdout);
    assert.equal(printed.result, "published");
    assert.equal(printed.url, FAKE_PR_URL);
    assert.ok(Array.isArray(printed.warnings), "warnings");
    assert.equal(existsSync(taskDirOf(unit.repo)), false, "run/task is gone");
    assert.equal(existsSync(unitFile(unit.repo)), false, "the unit files are gone");
    const status = pb(unit.repo, "status");
    assert.equal(status.code, REFUSED);
    assert.match(status.stderr, NO_RUN);
  });

  const closing = {
    skip: () => publishRun({ commits: 0, approve: false }),
    local: () => publishRun({ publishMode: "none" }),
  };
  for (const [expected, make] of Object.entries(closing)) {
    test(`${expected}-removes-publish-run`, () => {
      const unit = make();

      const { result } = publishUnit(unit);

      assert.equal(result.code, 0, `pb publish: ${result.stderr}`);
      assert.equal(JSON.parse(result.stdout).result, expected);
      assert.equal(existsSync(taskDirOf(unit.repo)), false, "run/task is gone");
      assert.equal(existsSync(unitFile(unit.repo)), false, "the unit files are gone");
    });
  }

  test("refusal-keeps-publish-run", () => {
    const unit = publishRun({ fullSuite: { passed: true, head: "a".repeat(40) } });
    const unitBefore = readText(unitFile(unit.repo));

    const { gh, result } = publishUnit(unit);

    assertRefused(result, /pb test --full|not published/);
    assert.deepEqual(gh.calls(), [], "gh was not called");
    assert.equal(existsSync(ledgerFile(unit.repo)), true, "run/task/ledger.json stays");
    assert.equal(readText(unitFile(unit.repo)), unitBefore, "unit.json stays");
  });
});

describe("next-action-auto-pass", () => {
  test("next-action-names-pb-publish-for-bound-auto-pass", () => {
    const lens = { lenses: ["bugs"], findings: 0 };
    const { repo } = publishRun({ approve: false, mode: "auto", cleanLenses: true, tasks: [{ lenses: { "safety-net": lens } }] });
    assert.equal(evalGate(repo).result, "auto-pass", "the auto policy passes G:publish by itself");

    const action = statusAction(repo);

    assert.ok(action.includes(pbCommand("publish")), `the action names pb publish: ${action}`);
    assert.equal(action.includes(pbCommand("gate eval")), false, "it does not send the run back to pb gate eval");
  });
  // The next-action side of a bare auto record is covered by "an auto record at G:publish is not an approval either"; this is
  // the complementary check on the gate itself: eval voids the bare record and asks.
  test("next-action-bare-auto-says-gate-due", () => {
    const { repo } = publishRun({ approve: false });
    changeLedger(repo, (ledger) => ({ gates: { ...ledger.gates, "G:publish": { source: "auto" } } }));

    const asked = evalGate(repo);

    assert.equal(asked.result, "needs-human");
    assert.equal(Object.hasOwn(repo.ledger().gates, "G:publish"), false, "the bare record is voided out of the gates");
    assert.deepEqual(repo.ledger().voidedGates.map(({ record }) => record), [{ source: "auto" }]);
    assert.match(repo.ledger().voidedGates[0].reason, /carries no binding/, "the void reason says the record has no binding");
  });
});

describe("new-sha-voids-publish-approval", () => {
  test("rebased-sha-voids-publish-approval", () => {
    const unit = publishRun();
    const { repo, branch } = unit;
    const approvedHead = git(repo, "rev-parse", "HEAD");
    pushFromSecondClone(repo, "moved-upstream");
    git(repo, "fetch", "-q", "origin");
    git(repo, "rebase", "-q", "origin/main");
    const rebasedHead = git(repo, "rev-parse", "HEAD");
    assert.notEqual(rebasedHead, approvedHead, "the rebase moved HEAD");

    const { gh, result } = publishUnit(unit);

    assert.notEqual(result.code, 0, `the old approval must not publish: ${result.stdout}`);
    assert.doesNotMatch(result.stdout, /"result":\s*"published"/, "not published");
    assert.match(result.stderr, new RegExp(`approval no longer holds: HEAD moved from ${approvedHead.slice(0, 7)} to ${rebasedHead.slice(0, 7)}`), `the refusal names the HEAD change: ${result.stderr}`);
    assert.equal(remoteRef(repo, `refs/heads/${branch}`), null, "the unit branch was not pushed to origin");
    assert.equal(gh.calls().some((call) => JSON.stringify(call).includes("create")), false, `no pr create: ${JSON.stringify(gh.calls())}`);
  });
});

// Scenario: unticked-plan-box-blocks-publish. A unit with an unticked [HUMAN] box is not done.
describe("unticked-plan-box-blocks-publish", () => {
  test("run-open-publish-refuses-unticked-human-box", () => {
    const repo = endedTaskUnit({ tasks: [{ title: "Task 1: Fix the export" }] });
    writeFileSync(
      join(repo.dir, ".pairingbuddy", "plan.md"),
      "# Plan\n\n#### PR: Export\n\n- [x] **Task 1: Fix the export**\n- [ ] **Task 2: [HUMAN] Check the fix by hand**\n",
    );
    changeUnit(repo, { plan: ".pairingbuddy/plan.md", unit: "Export" });

    const result = pb(repo, "run", "open", "--kind", "publish");

    assert.notEqual(result.code, 0, `an unticked box refuses, stdout ${result.stdout}`);
    assert.match(result.stdout + result.stderr, /Task 2: \[HUMAN\] Check the fix by hand/, "it names the unticked box");
    assert.equal(existsSync(taskDirOf(repo)), false, "no publish run was opened");
  });

  test("run-open-publish-opens-with-the-human-box-ticked", () => {
    const repo = endedTaskUnit({ tasks: [{ title: "Task 1: Fix the export" }] });
    writeFileSync(
      join(repo.dir, ".pairingbuddy", "plan.md"),
      "# Plan\n\n#### PR: Export\n\n- [x] **Task 1: Fix the export**\n- [x] **Task 2: [HUMAN] Check the fix by hand**\n",
    );
    changeUnit(repo, { plan: ".pairingbuddy/plan.md", unit: "Export" });

    const result = pb(repo, "run", "open", "--kind", "publish");

    assert.equal(result.code, 0, `a ticked human box does not block, stderr ${result.stderr}`);
    assert.equal(existsSync(taskDirOf(repo)), true, "the publish run was opened");
  });
});

test("refactoring-unit-opens-publish-run", () => {
  const refactoringTask = {
    title: "Task A",
    stages: ["code-config", "code-safety-net", "code-refactor-scope", "code-refactor-apply", "code-safety-net"],
    gateSources: { "G:scope": "auto", "G:task-end": "auto" },
  };
  const repo = endedTaskUnit({ tasks: [refactoringTask] });

  const result = pb(repo, "run", "open", "--kind", "publish");

  assert.equal(result.code, 0, `a refactoring unit has no GREEN and still opens its publish run: ${result.stderr}`);
  assert.doesNotMatch(result.stderr, /GREEN/, "no refusal for a missing GREEN");
  const printed = JSON.parse(result.stdout);
  assert.equal(printed.kind, "publish");
  assert.deepEqual(JSON.parse(pb(repo, "status").stdout).next, { stage: "pr-draft", attempt: 1 }, "the publish run starts at pr-draft");
});

// Scenario: unit-end-removes-worktree

// The root checkout, where git lists the worktrees: the unit's own worktree is the repo's dir and goes at unit end.
const rootOf = (repo) => ({ dir: repo.rootDir });
const listedWorktrees = (repo) => git(rootOf(repo), "worktree", "list", "--porcelain").split("\n");

test("clean-worktree-removed-after-keep-local", () => {
  const { repo } = publishRun({ approve: false });
  const worktree = readUnitRecord(repo).worktree;
  assert.equal(worktree, repo.dir, "the publish run runs in the worktree pb unit open made");
  assert.ok(existsSync(worktree), "the unit's worktree exists before keep-local");

  keepLocalThroughTap(repo);

  assert.equal(existsSync(worktree), false, "the clean worktree folder is gone after the unit ended");
  assert.equal(listedWorktrees(repo).includes(`worktree ${worktree}`), false, "git no longer lists the worktree");
});

test("branch-stays-after-removal", () => {
  const { repo, branch } = publishRun({ approve: false });
  const worktree = readUnitRecord(repo).worktree;
  const branchTipBefore = git(repo, "rev-parse", "--verify", `refs/heads/${branch}`);

  keepLocalThroughTap(repo);

  assert.equal(existsSync(worktree), false, "the worktree was removed at unit end");
  assert.equal(git(rootOf(repo), "rev-parse", "--verify", `refs/heads/${branch}`), branchTipBefore, "the unit branch still exists at the same commit");
});

test("dirty-worktree-kept-and-reported", () => {
  const { repo, branch } = publishRun({ approve: false });
  const worktree = readUnitRecord(repo).worktree;
  writeFileSync(join(worktree, "uncommitted.txt"), "work in progress\n");
  const gh = installGhShim();
  const merged = viewEnv({ head: branch, base: "main", state: "MERGED" });

  const result = pbWithEnv(repo, gh.env(merged), "unit", "cleanup");

  assert.equal(result.code, 0, `pb unit cleanup with a dirty worktree: ${result.stderr}`);
  assert.ok(existsSync(join(worktree, "uncommitted.txt")), "the dirty worktree and its file are kept");
  let said;
  assert.doesNotThrow(() => { said = JSON.parse(result.stdout); }, `the clean-up prints JSON, stdout ${result.stdout}`);
  assert.equal(said.result, "kept", "the clean-up reports the unit as kept");
  assert.ok(said.reason.includes(worktree), `the reason names the worktree path, reason ${said.reason}`);
  assert.match(said.reason, /worktree.*dirty|dirty.*worktree/i, "the reason says the worktree was kept because it is dirty");
});

// Scenario: legacy-unit-keeps-working

test("legacy-unit-end-removes-nothing", () => {
  // A legacy unit record has no worktree field; another clean worktree exists that the unit does not own.
  const { repo, head } = publishRun({ approve: false });
  const bystander = join(repo.rootDir, "worktrees", "bystander-worktree");
  git(rootOf(repo), "worktree", "add", "-q", "--detach", bystander, head);
  changeUnit(repo, { worktree: undefined });
  assert.equal("worktree" in readUnitRecord(repo), false, "the legacy record names no worktree");
  const worktreesBefore = git(rootOf(repo), "worktree", "list", "--porcelain");

  keepLocalThroughTap(repo);

  assert.equal(existsSync(taskDirOf(repo)), false, "the unit ended: run/task is gone");
  assert.ok(existsSync(bystander), "no worktree was removed at the end of a legacy unit");
  assert.equal(git(rootOf(repo), "worktree", "list", "--porcelain"), worktreesBefore, "git lists the same worktrees as before");
});

// Scenario publish-run-open-from-worktree: the unit branch is checked out only in its worktree, the root on main.
test("run-open-publish-succeeds-root-on-main", () => {
  const { repo, branch } = publishableUnit({ approval: "none" });
  rmSync(taskDirOf(repo), { recursive: true });
  writeTaskJson(repo);
  const worktree = readUnitRecord(repo).worktree;
  assert.equal(worktree, repo.dir, "the command runs in the unit's worktree");
  assert.equal(git(rootOf(repo), "rev-parse", "--abbrev-ref", "HEAD"), "main", "the root checkout is on main");
  assert.notEqual(branch, "main", "the unit branch is its own branch");

  const opened = pb(repo, "run", "open", "--kind", "publish");

  assert.equal(opened.code, 0, `run open --kind publish from the worktree: ${opened.stderr}`);
  assert.equal(JSON.parse(opened.stdout).kind, "publish", "the publish run is opened");
});

// Scenario run-open-publish-from-unit-worktree: the run's branch is the unit's, not the root's main.
test("run-open-publish-root-on-main", () => {
  const { repo, branch } = publishableUnit({ approval: "none" });
  rmSync(taskDirOf(repo), { recursive: true });
  writeTaskJson(repo);
  assert.equal(git(rootOf(repo), "rev-parse", "--abbrev-ref", "HEAD"), "main", "the root checkout is on main");
  assert.notEqual(branch, "main", "the unit branch is its own branch");

  const opened = pb(repo, "run", "open", "--kind", "publish");

  assert.equal(opened.code, 0, `run open --kind publish from the worktree: ${opened.stderr}`);
  assert.equal(JSON.parse(opened.stdout).branch, branch, "the run reports the unit branch, not main, as its branch");
});

test("run-open-publish-needs-no-branch-checkout-in-root", () => {
  const { repo, branch } = publishableUnit({ approval: "none" });
  rmSync(taskDirOf(repo), { recursive: true });
  writeTaskJson(repo);
  const rootHeadBefore = git(rootOf(repo), "rev-parse", "HEAD");

  const opened = pb(repo, "run", "open", "--kind", "publish");

  assert.equal(opened.code, 0, `run open --kind publish from the worktree: ${opened.stderr}`);
  assert.equal(git(rootOf(repo), "rev-parse", "--abbrev-ref", "HEAD"), "main", "the root checkout is still on main, not switched or detached");
  assert.equal(git(rootOf(repo), "rev-parse", "HEAD"), rootHeadBefore, "the root checkout's HEAD did not move");
  const rootEntry = listedWorktrees(repo).join("\n").split("\n\n")[0];
  assert.doesNotMatch(rootEntry, new RegExp(`branch refs/heads/${branch}$`, "m"), "the unit branch is not checked out in the root");
});

// Scenario keep-local-from-worktree: keep-local ends the unit with the branch only in its worktree.
test("keep-local-succeeds-root-on-main", () => {
  const { repo, branch } = publishRun({ approve: false });
  const worktree = readUnitRecord(repo).worktree;
  assert.equal(worktree, repo.dir, "the unit end runs in the unit's worktree");
  assert.equal(git(rootOf(repo), "rev-parse", "--abbrev-ref", "HEAD"), "main", "the root checkout is on main before the unit end");

  const gh = keepLocalThroughTap(repo);

  assert.equal(existsSync(taskDirOf(repo)), false, "the unit ended: run/task is gone");
  assert.equal(existsSync(worktree), false, "the unit's worktree was removed at the end");
  assert.equal(remoteRef(repo, `refs/heads/${branch}`), null, "nothing was pushed");
  assert.deepEqual(gh.calls(), [], "gh was not called");
});

test("keep-local-publish-root-on-main", () => {
  const unit = publishRun({ approve: false });
  const { repo, branch } = unit;
  const worktree = readUnitRecord(repo).worktree;
  assert.equal(worktree, repo.dir, "the unit end runs in the unit's worktree");
  assert.equal(git(rootOf(repo), "rev-parse", "--abbrev-ref", "HEAD"), "main", "the root checkout is on main");
  changeLedger(repo, (ledger) => ({ gates: { ...ledger.gates, "G:publish": { source: "human", answer: "keep-local" } } }));

  const { gh, result } = publishUnit(unit);

  assert.equal(result.code, 0, `pb publish from the unit's worktree: ${result.stderr}`);
  assert.equal(JSON.parse(result.stdout).result, "kept-local", "pb publish reports the unit kept local");
  assert.equal(existsSync(unitFile(repo)), false, "the unit files are closed");
  assert.equal(existsSync(taskDirOf(repo)), false, "the publish run is ended");
  assert.equal(existsSync(worktree), false, "the unit's worktree was removed");
  assert.equal(remoteRef(repo, `refs/heads/${branch}`), null, "nothing was pushed");
  assert.deepEqual(gh.calls(), [], "gh was not called");
});

test("keep-local-keeps-branch-and-root-on-main", () => {
  const { repo, branch } = publishRun({ approve: false });
  const branchTipBefore = git(rootOf(repo), "rev-parse", "--verify", `refs/heads/${branch}`);
  const rootHeadBefore = git(rootOf(repo), "rev-parse", "HEAD");

  keepLocalThroughTap(repo);

  assert.equal(git(rootOf(repo), "rev-parse", "--verify", `refs/heads/${branch}`), branchTipBefore, "the unit branch still exists with its commits");
  assert.equal(git(rootOf(repo), "rev-parse", "--abbrev-ref", "HEAD"), "main", "the root checkout is still on main");
  assert.equal(git(rootOf(repo), "rev-parse", "HEAD"), rootHeadBefore, "the root checkout's HEAD did not move");
});

// Scenario keep-local-from-unit-worktree: the unit branch and its commits outlive the removed worktree.
test("keep-local-leaves-unit-branch-and-commits", () => {
  const unit = publishRun({ approve: false, commits: 2 });
  const { repo, branch } = unit;
  const worktree = readUnitRecord(repo).worktree;
  const branchTipBefore = git(rootOf(repo), "rev-parse", "--verify", `refs/heads/${branch}`);
  const commitsBefore = git(rootOf(repo), "rev-list", "--count", `main..${branch}`);
  assert.equal(commitsBefore, "2", "the unit branch has its two commits before keep-local");
  changeLedger(repo, (ledger) => ({ gates: { ...ledger.gates, "G:publish": { source: "human", answer: "keep-local" } } }));

  const { result } = publishUnit(unit);

  assert.equal(result.code, 0, `pb publish from the unit's worktree: ${result.stderr}`);
  assert.equal(JSON.parse(result.stdout).result, "kept-local", "pb publish reports the unit kept local");
  assert.equal(existsSync(worktree), false, "the unit's worktree was removed");
  assert.equal(git(rootOf(repo), "rev-parse", "--verify", `refs/heads/${branch}`), branchTipBefore, "the unit branch still exists at the same commit");
  assert.equal(git(rootOf(repo), "rev-list", "--count", `main..${branch}`), commitsBefore, "the unit's commits are all still on the branch");
});

// Scenario publish-run-fixture-real-worktree: the shared publishRun fixture uses the real worktree pb unit open makes.
test("fixture-root-on-main-branch-not-in-root", () => {
  const { repo, branch } = publishRun({ approve: false });

  const entries = listedWorktrees(repo).join("\n").split("\n\n").filter(Boolean);
  const rootEntry = entries.find((entry) => entry.startsWith(`worktree ${repo.rootDir}\n`));
  const checkedOutBranches = entries.flatMap((entry) => entry.split("\n").filter((line) => line === `branch refs/heads/${branch}`));

  assert.notEqual(repo.dir, repo.rootDir, "the repo the fixture returns is not the root checkout");
  assert.equal(git(rootOf(repo), "rev-parse", "--abbrev-ref", "HEAD"), "main", "the root checkout is on main");
  assert.ok(rootEntry !== undefined, "git lists the root checkout");
  assert.doesNotMatch(rootEntry, new RegExp(`branch refs/heads/${branch}$`, "m"), "the unit branch is not checked out in the root");
  assert.equal(checkedOutBranches.length, 1, "the unit branch is checked out in exactly one worktree");
  assert.ok(entries.some((entry) => entry.startsWith(`worktree ${repo.dir}\n`) && entry.includes(`branch refs/heads/${branch}`)), "that worktree is the one the fixture returns");
});

test("fixture-keeps-recorded-worktree", () => {
  const { repo } = publishRun({ approve: false });

  const recorded = readUnitRecord(repo).worktree;
  const listed = listedWorktrees(repo);

  assert.equal(typeof recorded, "string", "unit.json keeps the worktree field pb unit open recorded");
  assert.equal(recorded, repo.dir, "the recorded worktree is the one the fixture returns");
  assert.ok(listed.includes(`worktree ${recorded}`), "git worktree list lists the recorded worktree");
});

test("fixture-has-no-stand-in-detached-worktree", () => {
  const { repo } = publishRun({ approve: false });

  const entries = listedWorktrees(repo).join("\n").split("\n\n").filter(Boolean);
  const extras = entries.filter((entry) => !entry.startsWith(`worktree ${repo.rootDir}\n`));

  assert.equal(extras.length, 1, "the unit's worktree is the only worktree besides the root");
  assert.ok(extras[0].startsWith(`worktree ${repo.dir}\n`), "that worktree is the one pb unit open made");
  assert.equal(entries.filter((entry) => /^detached$/m.test(entry)).length, 0, "no worktree is detached");
});

test("fixture-no-dropRecordedWorktree-in-unit-end-tests", () => {
  const jsDir = join(ROOT, "tests", "js");
  const definesIt = "cli-repo-fixture.mjs";
  const standIn = new RegExp(`(?<![-\\w])(${["drop", "RecordedWorktree"].join("")}|${["ends", "Worktree"].join("")})(?![-\\w])`, "g");

  const offenders = readdirSync(jsDir)
    .filter((name) => name.endsWith(".mjs") && name !== definesIt)
    .flatMap((name) => {
      const found = readFileSync(join(jsDir, name), "utf8").match(standIn) ?? [];
      return found.length > 0 ? [`${name}: ${found.length} use(s)`] : [];
    });

  assert.deepEqual(offenders, [], "no unit-end test or fixture helper drops the recorded worktree or opts out through the worktree flag");
});

// Scenario run-open-publish-from-unit-worktree: the protected-branch guard judges the unit's own checkout, not the root's.
test("run-open-publish-still-refuses-unit-on-protected-branch", () => {
  const { repo, branch } = publishableUnit({ approval: "none" });
  rmSync(taskDirOf(repo), { recursive: true });
  writeTaskJson(repo);
  writeFileSync(gitConfigPath(repo), JSON.stringify({ protected_branches: [branch] }));
  assert.equal(git(rootOf(repo), "rev-parse", "--abbrev-ref", "HEAD"), "main", "the root checkout is on main");
  assert.equal(git(repo, "rev-parse", "--abbrev-ref", "HEAD"), branch, "the unit's worktree is on the unit branch");

  const opened = pb(repo, "run", "open", "--kind", "publish");

  assertRefused(opened, new RegExp(`protected branch ${branch}`));
  assert.equal(existsSync(ledgerFile(repo)), false, "no publish run was opened");
});

// Scenario run-open-publish-from-unit-worktree: dirtiness is judged in the unit's worktree, not in the root.
test("run-open-publish-refuses-dirty-unit-worktree-not-root", () => {
  const { repo } = publishableUnit({ approval: "none" });
  rmSync(taskDirOf(repo), { recursive: true });
  writeTaskJson(repo);
  writeFileSync(join(rootOf(repo).dir, "root-only.txt"), "not the unit's work\n");
  writeFileSync(join(repo.dir, "worktree-only.txt"), "the unit's work in progress\n");
  assert.notEqual(repo.dir, repo.rootDir, "the unit's worktree is not the root checkout");

  const opened = pb(repo, "run", "open", "--kind", "publish");

  assertRefused(opened, /dirty/);
  assert.match(opened.stderr, /worktree-only\.txt/, "the refusal names the file dirty in the unit's worktree");
  assert.doesNotMatch(opened.stderr, /root-only\.txt/, "the file dirty only in the root is not the unit's and is not named");
  assert.equal(existsSync(ledgerFile(repo)), false, "no publish run was opened");
});

// Scenario old-way-unit-without-worktree: a unit opened the old way (the branch checked out in the root, no worktree
// recorded) still opens its publish run and publishes in the root checkout. The unit's state moves from the worktree
// pb unit open made into the root, as pb unit open leaves it for a unit that adopts the checkout it was opened in.
function intoRootCheckout(unit) {
  const { repo, branch } = unit;
  const worktree = readUnitRecord(repo).worktree;
  const root = repo.rootDir;
  for (const name of readdirSync(join(worktree, ".pairingbuddy")).filter((entry) => entry !== "test-config.json")) {
    renameSync(join(worktree, ".pairingbuddy", name), join(root, ".pairingbuddy", name));
  }
  git({ dir: root }, "worktree", "remove", "--force", worktree);
  git({ dir: root }, "checkout", "-q", branch);
  changeUnit(repo, { worktree: undefined });
  return unit;
}

test("old-unit-publish-run-open-and-publish", () => {
  const opening = intoRootCheckout(publishableUnit({ approval: "none" }));
  const { repo } = opening;
  rmSync(taskDirOf(repo), { recursive: true });
  writeTaskJson(repo);
  assert.equal(repo.dir, repo.rootDir, "the old-way unit runs in the root checkout");
  assert.equal("worktree" in readUnitRecord(repo), false, "unit.json records no worktree");
  assert.equal(git(repo, "rev-parse", "--abbrev-ref", "HEAD"), opening.branch, "the root has the unit branch checked out");

  const opened = pb(repo, "run", "open", "--kind", "publish");

  assert.equal(opened.code, 0, `run open --kind publish on the root's own unit branch: ${opened.stderr}`);
  assert.equal(JSON.parse(opened.stdout).kind, "publish", "the publish run is opened");

  const unit = intoRootCheckout(publishableUnit({}));
  const { gh, result } = publishUnit(unit);

  assert.equal(result.code, 0, `pb publish on the root's own unit branch: ${result.stderr}`);
  assert.equal(JSON.parse(result.stdout).result, "published", "pb publish reports published");
  assert.equal(remoteRef(unit.repo, `refs/heads/${unit.branch}`), unit.head, "the unit branch was pushed at HEAD");
  assert.equal(gh.prCreates().length, 1, "gh pr create was called once");
  const reports = join(unit.repo.rootDir, ".pairingbuddy", "reports", "runs");
  assert.ok(existsSync(reports) && readdirSync(reports).length > 0, "the ended run's report is in the root's reports/runs");
});
