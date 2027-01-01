// A merge that names the base as its second parent but dropped the base's work (shared-node/dropped-base-work.mjs) is
// never recorded, ticked or published, through the real CLI at every place pb takes such a merge in or accepts one: the
// take-in (pb unit status, pb unit rebase, a code run's base first), pb's own merge, the restack, the task end (a Mend's
// among them), the publish run's open and pb publish. Unpushed and at HEAD, pb rolls it back and takes the base in again
// under auto, and stops for the human outside auto; pushed, it adds the task that brings the base's work back, never a
// force-push.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";

import { env, ignorePlan, makeRepo, pb, pbWithEnv, pushFromSecondClone } from "./cli-repo-fixture.mjs";
import { FAKE_PR_URL } from "./gh-shim-fixture.mjs";
import { recordGreenFullSuite } from "./ledger-fixture.mjs";
import { publishRun, publishUnit } from "./publishable-unit-fixture.mjs";

const outputOf = (result) => result.stderr + result.stdout;
const unitPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "unit.json");
const readUnit = (repo) => JSON.parse(readFileSync(unitPath(repo), "utf8"));
const writeUnit = (repo, unit) => writeFileSync(unitPath(repo), `${JSON.stringify(unit, null, 2)}\n`);
const git = (repo, ...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
const AUTO = { PAIRINGBUDDY_GATE_POLICY: "auto" };
const PLAN_PATH = ".pairingbuddy/plan.md";
const PLAN = ["# Plan", "", "## Tasks", "", "### Tracer 1: Data", "", "#### PR: First", "", `PR: ${FAKE_PR_URL}`, "", "- [x] **Task A**", "", "  Add the first part.", "", "#### PR: Second", "", "- [x] **Task B**", "", "  Build the second part.", ""].join("\n");

const taskRecord = (head) => ({ title: "Task B", stages: [], gateSources: {}, lenses: {}, headSha: head, reportSummary: null, blocking: [], attempts: {}, lessons: [], spend: null, fullSuite: { passed: true, head } });

// A chore unit "Second" of a plan with one ended task (own.txt), then the base moved (base1.txt) and the branch took it in
// by a merge that kept only the unit's side ("ours"): the base's file never came in. push: the branch was pushed with it.
// planless: the unit's record names no plan, as a unit opened from its pull request (pb unit fix) records none.
function unitWithDroppedMerge({ push = false, planless = false, publishFirst = false } = {}) {
  const repo = makeRepo({ openTask: false, remote: true });
  assert.equal(pb(repo, "unit", "open", "--type", "chore", "--slug", "second").code, 0);
  writeFileSync(join(repo.dir, "fake.mjs"), "process.exit(0);\n");
  writeFileSync(join(repo.dir, "own.txt"), "own\n");
  git(repo, "add", "fake.mjs", "own.txt");
  git(repo, "commit", "-q", "-m", "first task");
  const own = git(repo, "rev-parse", "HEAD");
  writeFileSync(join(repo.dir, PLAN_PATH), PLAN);
  ignorePlan(repo.dir, PLAN_PATH);
  const unit = readUnit(repo);
  const named = planless ? { unit: null, plan: null } : { unit: "Second", plan: PLAN_PATH };
  writeUnit(repo, { ...unit, ...named, tasks: [taskRecord(own)], commits: [own] });
  // publishFirst: pb's own publish run was open (its draft written, nothing pushed) before the merge came in.
  if (publishFirst) assert.equal(pb(repo, "run", "open", "--kind", "publish").code, 0);
  const newTip = pushFromSecondClone(repo, "base1.txt");
  git(repo, "fetch", "-q", "origin");
  git(repo, "merge", "-q", "-s", "ours", "--no-edit", "origin/main");
  const merge = git(repo, "rev-parse", "HEAD");
  if (push) git(repo, "push", "-q", "origin", unit.branch);
  return { repo, own, newTip, merge, oldBase: unit.baseSha, branch: unit.branch };
}

const inHead = (repo, file) => git(repo, "ls-tree", "--name-only", "HEAD", file) === file;
const recordedMerges = (repo) => [...(readUnit(repo).baseMerges ?? []), ...(readUnit(repo).mergeConflicts ?? [])].map(({ sha }) => sha);

describe("the take-in never records a merge that dropped the base's work", () => {
  test("outside auto, pb unit status stops for the human: the merge, its count of dropped files, and the remedy", () => {
    const { repo, merge, own, oldBase } = unitWithDroppedMerge();

    const result = pb(repo, "unit", "status");

    assert.equal(result.code, 1, outputOf(result));
    assert.match(outputOf(result), new RegExp(merge.slice(0, 12)));
    assert.match(outputOf(result), /dropped its work in 1 file the unit never changed \(base1\.txt\)/);
    assert.match(outputOf(result), new RegExp(`git reset --keep ${own.slice(0, 12)}`), "the remedy: back to the merge's first parent");
    assert.equal(git(repo, "rev-parse", "HEAD"), merge, "nothing was rolled back outside auto");
    assert.equal(recordedMerges(repo).includes(merge), false, "the merge is never recorded as a base merge");
    assert.equal(readUnit(repo).baseSha, oldBase, "the take-in is never recorded as done");
  });

  test("pb unit rebase stops the same way", () => {
    const { repo, merge } = unitWithDroppedMerge();

    const result = pb(repo, "unit", "rebase");

    assert.equal(result.code, 1, outputOf(result));
    assert.match(outputOf(result), /dropped its work in 1 file/);
    assert.equal(git(repo, "rev-parse", "HEAD"), merge);
  });

  test("under auto, an unpushed merge at HEAD is rolled back to its first parent and the base taken in again", () => {
    const { repo, merge, own, newTip } = unitWithDroppedMerge();

    const result = pbWithEnv(repo, AUTO, "unit", "status");

    assert.equal(result.code, 0, outputOf(result));
    const out = JSON.parse(result.stdout);
    assert.equal(out.droppedMergeUndone?.sha, merge, result.stdout);
    assert.equal(out.droppedMergeUndone?.count, 1);
    assert.equal(git(repo, "rev-parse", "HEAD^1"), own, "the redone merge stands on the unit's own commit");
    assert.equal(git(repo, "rev-parse", "HEAD^2"), newTip);
    assert.equal(inHead(repo, "base1.txt"), true, "the base's work came in this time");
    assert.equal(readUnit(repo).baseSha, newTip);
    assert.equal(recordedMerges(repo).includes(merge), false);
  });

  test("a pushed merge is never rolled back or force-pushed: pb adds the task that brings the base's work back", () => {
    const { repo, merge, branch } = unitWithDroppedMerge({ push: true });

    const result = pbWithEnv(repo, AUTO, "unit", "status");

    assert.equal(result.code, 0, outputOf(result));
    const out = JSON.parse(result.stdout);
    assert.equal(out.status, "held", result.stdout);
    assert.match(out.held, /dropped its work in 1 file/);
    assert.equal(out.droppedBaseWork?.sha, merge);
    assert.equal(git(repo, "rev-parse", "HEAD"), merge, "a pushed merge is never rolled back");
    assert.equal(git(repo, "ls-remote", "origin", `refs/heads/${branch}`).split(/\s/)[0], merge, "nothing was pushed over it");
    const plan = readFileSync(join(repo.dir, PLAN_PATH), "utf8");
    assert.match(plan, new RegExp(`- \\[ \\] \\*\\*Restore the base's work the merge ${merge.slice(0, 7)} dropped\\*\\*`));
    assert.match(plan, /base1\.txt/);
    assert.equal(recordedMerges(repo).includes(merge), false);

    const again = pbWithEnv(repo, AUTO, "unit", "status");
    assert.equal(again.code, 0, outputOf(again));
    assert.equal(readFileSync(join(repo.dir, PLAN_PATH), "utf8").split("Restore the base's work").length, 2, "the task is added once");
  });

  test("pb plan next adds that task too, and names it as the unit's next", () => {
    const { repo, merge } = unitWithDroppedMerge({ push: true });

    const next = pb(repo, "plan", "next", PLAN_PATH);

    assert.equal(next.code, 0, outputOf(next));
    assert.equal(JSON.parse(next.stdout).next?.title, `Restore the base's work the merge ${merge.slice(0, 7)} dropped`, next.stdout);
  });

  test("once a commit brings the base's files back, the take-in records the merge as any other", () => {
    const { repo, merge, newTip } = unitWithDroppedMerge({ push: true });
    git(repo, "checkout", newTip, "--", "base1.txt");
    git(repo, "commit", "-q", "-m", "fix: restore the base's work");

    const result = pb(repo, "unit", "status");

    assert.equal(result.code, 0, outputOf(result));
    assert.equal(JSON.parse(result.stdout).droppedBaseWork, undefined, result.stdout);
    assert.equal(readUnit(repo).baseSha, newTip);
    assert.equal(recordedMerges(repo).includes(merge), true, "the repaired merge is recorded");
  });

  test("a code run's base first records nothing, and the run's next step is that stop, never a stage", () => {
    const { repo, merge, oldBase } = unitWithDroppedMerge();
    writeFileSync(join(repo.dir, ".pairingbuddy", "task.json"), JSON.stringify({ description: "Do the next thing" }));

    const opened = pb(repo, "run", "open", "--kind", "code");

    assert.equal(opened.code, 0, outputOf(opened));
    assert.match(JSON.parse(opened.stdout).baseFirst?.refused ?? "", /dropped its work in 1 file/, opened.stdout);
    assert.equal(git(repo, "rev-parse", "HEAD"), merge);
    assert.equal(readUnit(repo).baseSha, oldBase);
    const action = pb(repo, "status", "--action");
    assert.equal(action.code, 0, outputOf(action));
    assert.match(JSON.parse(action.stdout).action, /would refuse[\s\S]*dropped its work[\s\S]*git reset --keep[\s\S]*unit status/);
  });

  test("a merge an earlier pb recorded as taken in is still named before the next stage", () => {
    const { repo, newTip } = unitWithDroppedMerge();
    writeUnit(repo, { ...readUnit(repo), baseSha: newTip });
    writeFileSync(join(repo.dir, ".pairingbuddy", "task.json"), JSON.stringify({ description: "Do the next thing" }));
    assert.equal(pb(repo, "run", "open", "--kind", "code").code, 0);

    const action = pb(repo, "status", "--action");

    assert.equal(action.code, 0, outputOf(action));
    assert.match(JSON.parse(action.stdout).action, /would refuse[\s\S]*dropped its work[\s\S]*git reset --keep[\s\S]*unit status/);
  });
});

// Live (T11w, 2026-12-26): a unit opened from its pull request records no plan, so pb unit status refused with "no plan to
// hold the task", and pb status --action named pb unit status again and again. Such a unit runs its tasks from its own
// record (its Mends and reworks do), so the task that brings the base's work back is its own next step there.
describe("a unit with no plan on its record brings the base's work back through a task of its own", () => {
  const restore = (merge) => `Restore the base's work the merge ${merge.slice(0, 7)} dropped`;
  const ledgerOf = (repo) => JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"), "utf8"));
  const actionOf = (repo, extra = {}) => {
    const result = pbWithEnv(repo, extra, "status", "--action");
    assert.equal(result.code, 0, outputOf(result));
    return JSON.parse(result.stdout);
  };

  test("pb unit status holds the merge and names the task from the unit's record, never a refusal", () => {
    const { repo, merge } = unitWithDroppedMerge({ push: true, planless: true });

    const result = pbWithEnv(repo, AUTO, "unit", "status");

    assert.equal(result.code, 0, outputOf(result));
    const out = JSON.parse(result.stdout);
    assert.equal(out.status, "held", result.stdout);
    assert.equal(out.droppedBaseWork?.sha, merge);
    assert.match(out.next, /run open --kind code/);
    assert.ok(out.next.includes(restore(merge)), out.next);
    assert.equal(git(repo, "rev-parse", "HEAD"), merge, "a pushed merge is never rolled back");
  });

  test("with no run open pb status --action names that task's code run, not pb unit status", () => {
    const { repo, merge } = unitWithDroppedMerge({ push: true, planless: true });

    const { action } = actionOf(repo);

    assert.match(action, /dropped the base's work/);
    assert.match(action, /run open --kind code/);
    assert.ok(action.includes(restore(merge)), action);
    assert.doesNotMatch(action, /Run (?:node )?\S*pb(?:\.mjs)? unit status/);
  });

  test("pb run open --kind code takes the task from the record, and its run builds on: the merge holds no stage of its own fix", () => {
    const { repo, merge } = unitWithDroppedMerge({ push: true, planless: true });

    const opened = pb(repo, "run", "open", "--kind", "code");

    assert.equal(opened.code, 0, outputOf(opened));
    assert.ok(String(ledgerOf(repo).task).startsWith(restore(merge)), ledgerOf(repo).task);
    assert.match(String(ledgerOf(repo).task), /base1\.txt/, "the task names the files to bring back");
    assert.doesNotMatch(actionOf(repo).action, /dropped the base's work/, "the restore run itself is never held by the merge it repairs");
  });

  // Live, 2026-12-26 (Gap 12): with the restore run open, status --action said the base moved and to run pb unit status,
  // and pb unit status said the unit was held and to open the restore run, which was open. The base waits for the
  // restore: the run's stages go on, and the base comes in once the restore commit lands.
  test("with the restore run open and the base moved, the run's next step is its first stage, never a take-in that holds", () => {
    const { repo, merge } = unitWithDroppedMerge({ push: true, planless: true });
    assert.equal(pb(repo, "run", "open", "--kind", "code").code, 0);
    pushFromSecondClone(repo, "base2.txt");
    git(repo, "fetch", "-q", "origin");

    const { action } = actionOf(repo, AUTO);

    assert.doesNotMatch(action, /unit status/, action);
    assert.match(action, /Start the workflow pairingbuddy:/, action);
    assert.equal(git(repo, "rev-parse", "HEAD"), merge, "nothing was merged on top of the dropped merge");

    // The restore commit lands: the base comes in then, the step pb names moves.
    git(repo, "checkout", "-q", "origin/main~1", "--", "base1.txt");
    git(repo, "commit", "-q", "-m", "restore base1.txt");
    assert.match(actionOf(repo, AUTO).action, /unit status/);
    const taken = pbWithEnv(repo, AUTO, "unit", "status");
    assert.equal(taken.code, 0, outputOf(taken));
    assert.notEqual(JSON.parse(taken.stdout).status, "held", taken.stdout);
    assert.ok(inHead(repo, "base2.txt"), "the moved base came in once the restore landed");
  });

  test("pb unit status in the open restore run names that run as the step, never opening it again", () => {
    const { repo } = unitWithDroppedMerge({ push: true, planless: true });
    assert.equal(pb(repo, "run", "open", "--kind", "code").code, 0);

    const result = pbWithEnv(repo, AUTO, "unit", "status");

    assert.equal(result.code, 0, outputOf(result));
    const out = JSON.parse(result.stdout);
    assert.doesNotMatch(out.next, /run open --kind code/, out.next);
    assert.match(out.next, /status --action/, out.next);
    assert.match(out.next, /restore run is open/, out.next);
  });

  test("in pb's own idle publish run, pb unit status ends that run and names the task's code run", () => {
    const { repo, merge } = unitWithDroppedMerge({ push: true, planless: true, publishFirst: true });
    assert.equal(ledgerOf(repo).kind, "publish");
    assert.match(actionOf(repo).action, /dropped the base's work[\s\S]*unit status/);

    const result = pbWithEnv(repo, AUTO, "unit", "status");

    assert.equal(result.code, 0, outputOf(result));
    assert.equal(JSON.parse(result.stdout).status, "held", result.stdout);
    assert.equal(existsSync(join(repo.dir, ".pairingbuddy", "run", "task")), false, "the idle publish run ended, nothing pushed");
    assert.equal(pb(repo, "run", "open", "--kind", "code").code, 0);
    assert.ok(String(ledgerOf(repo).task).startsWith(restore(merge)));
  });

  test("once that task ran and the work is still dropped, the stop is the human's, and pb status --action never names the verb that would refuse", () => {
    const { repo, merge } = unitWithDroppedMerge({ push: true, planless: true });
    const unit = readUnit(repo);
    writeUnit(repo, { ...unit, tasks: [...unit.tasks, { ...unit.tasks[0], title: restore(merge) }] });

    const refused = pbWithEnv(repo, AUTO, "unit", "status");
    assert.equal(refused.code, 1, outputOf(refused));
    assert.match(outputOf(refused), /human/);

    const read = actionOf(repo, AUTO);
    assert.doesNotMatch(read.action, /Run (?:node )?\S*pb(?:\.mjs)? unit status/, read.action);
    assert.match(read.action, /pb unit status would refuse/);
    assert.match(read.action, /--skip/, "the route around it: the unit is set aside with the refusal recorded, and the next step named");
    assert.equal(read.nothingCanGoOn ?? false, false);

    const skipped = pbWithEnv(repo, AUTO, "status", "--action", "--skip", "pb unit status would refuse on this state");
    assert.equal(skipped.code, 0, outputOf(skipped));
    assert.equal(JSON.parse(skipped.stdout).skipped?.set?.kind, "open-unit", skipped.stdout);
    assert.equal(existsSync(unitPath(repo)), false, "the unit is set aside, its branch and commits untouched");
    assert.equal(git(repo, "rev-parse", "HEAD"), merge);
  });

  test("in a run, a verb whose precondition fails is named as a refusal, never as the step, and refuses the same way", () => {
    const { repo, merge } = unitWithDroppedMerge({ push: true, planless: true, publishFirst: true });
    const unit = readUnit(repo);
    writeUnit(repo, { ...unit, tasks: [...unit.tasks, { ...unit.tasks[0], title: restore(merge) }] });

    const read = actionOf(repo);
    assert.doesNotMatch(read.action, /Run (?:node )?\S*pb(?:\.mjs)? unit status/, read.action);
    assert.match(read.action, /pb unit status would refuse/);

    const refused = pb(repo, "unit", "status");
    assert.equal(refused.code, 1);
    assert.match(outputOf(refused), /the base was not taken in, and nothing was recorded/);
  });
});

// Live, 2026-12-26 (pb gap 16): the restore run passed every stage with nothing to change, its agents said there was
// nothing to restore, and pb task end ran the detector again and refused, naming that same restore run, which was open
// and finished: a loop. The run that repairs a merge is never held by it at its own end: it ends, its verdict is recorded,
// and if the detector at HEAD still finds the merge, the stop is the human's, never the same task again.
describe("the restore run's own end", () => {
  const restore = (merge) => `Restore the base's work the merge ${merge.slice(0, 7)} dropped`;
  const ledgerPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
  const BUG_FIX = { stages: ["intake", "code-scenarios", "code-tdd", "code-safety-net"], gates: ["G:type", "G:scenarios", "G:task-end"] };

  // The open run marked as finished, every stage done and every gate passed, with a green full suite at HEAD.
  function finishRun(repo) {
    const configText = readFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"), "utf8");
    writeLedger(ledgerPath(repo), {
      ...readLedger(ledgerPath(repo)),
      taskType: "bug_fix",
      configHash: createHash("sha256").update(configText).digest("hex"),
      stage: { name: "code-safety-net", status: "done", runId: "wf_2", attempt: 1, startedAt: null },
      stages: BUG_FIX.stages.map((name) => ({ name, status: "done", attempt: 1 })),
      gates: Object.fromEntries(BUG_FIX.gates.map((gate) => [gate, { source: "auto" }])),
    });
    recordGreenFullSuite(repo.dir, ledgerPath(repo));
  }

  // A pushed dropped merge, and its restore run open (from the unit's record when planless, from the plan otherwise).
  function restoreRunOpen({ planless }) {
    const made = unitWithDroppedMerge({ push: true, planless });
    const { repo, merge } = made;
    if (!planless) {
      assert.equal(pb(repo, "plan", "next", PLAN_PATH).code, 0);
      writeFileSync(join(repo.dir, ".pairingbuddy", "task.json"), JSON.stringify({ description: restore(merge) }));
    }
    const opened = pb(repo, "run", "open", "--kind", "code");
    assert.equal(opened.code, 0, outputOf(opened));
    assert.ok(String(readLedger(ledgerPath(repo)).task).startsWith(restore(merge)));
    finishRun(repo);
    return made;
  }

  for (const planless of [true, false]) {
    const kind = planless ? "a unit with no plan" : "a unit of a plan";
    test(`${kind}: a finished restore run that changed nothing ends, never refused naming itself, with its verdict recorded`, () => {
      const { repo, merge } = restoreRunOpen({ planless });

      const ended = pbWithEnv(repo, AUTO, "task", "end");

      assert.equal(ended.code, 0, outputOf(ended));
      assert.equal(existsSync(join(repo.dir, ".pairingbuddy", "run", "task")), false, "the run ended");
      const record = readUnit(repo).tasks.at(-1);
      assert.ok(String(record.title).startsWith(restore(merge)), record.title);
      assert.deepEqual(record.repairVerdict, { merge, verdict: "nothing to restore", stillDropped: true });
      assert.deepEqual(JSON.parse(ended.stdout).repairVerdict, record.repairVerdict);
    });

    test(`${kind}: once the restore ran and the detector still finds the merge, the stop is the human's, never the same task again`, () => {
      const { repo, merge } = restoreRunOpen({ planless });
      assert.equal(pbWithEnv(repo, AUTO, "task", "end").code, 0);

      const status = pbWithEnv(repo, AUTO, "unit", "status");

      assert.equal(status.code, 1, outputOf(status));
      assert.match(outputOf(status), /human/);
      assert.ok(!outputOf(status).includes("run open --kind code"), outputOf(status));
      if (!planless) assert.equal(readFileSync(join(repo.dir, PLAN_PATH), "utf8").split(restore(merge)).length, 2, "the restore task is in the plan once, never added again");
    });
  }

  test("a finished restore run whose merge the detector no longer finds ends with nothing to restore, and the merge holds nothing", () => {
    const { repo, merge, newTip } = restoreRunOpen({ planless: true });
    // The base's file comes back by another hand (the detector at HEAD finds nothing more).
    git(repo, "checkout", newTip, "--", "base1.txt");
    git(repo, "commit", "-q", "-m", "restore base1.txt");
    recordGreenFullSuite(repo.dir, ledgerPath(repo));

    const ended = pbWithEnv(repo, AUTO, "task", "end");

    assert.equal(ended.code, 0, outputOf(ended));
    assert.equal(readUnit(repo).tasks.at(-1).repairVerdict, undefined, "no merge holds the unit at HEAD: nothing to record");
    assert.notEqual(git(repo, "rev-parse", "HEAD"), merge);
  });

  test("any other run still never ends on a branch that holds such a merge", () => {
    const { repo } = unitWithDroppedMerge({ push: true });
    writeFileSync(join(repo.dir, ".pairingbuddy", "task.json"), JSON.stringify({ description: "Do the next thing" }));
    assert.equal(pb(repo, "run", "open", "--kind", "code").code, 0);
    assert.equal(String(readLedger(ledgerPath(repo)).task), "Do the next thing", "setup: the open run is no restore run");
    finishRun(repo);

    const ended = pbWithEnv(repo, AUTO, "task", "end");

    assert.equal(ended.code, 1, outputOf(ended));
    assert.match(outputOf(ended), /dropped its work in 1 file/);
  });
});

describe("pb's own merge never drops the base's work", () => {
  test("a merge git's settings for the branch made with the unit's side only is undone, and nothing is recorded", () => {
    const repo = makeRepo({ openTask: false, remote: true });
    assert.equal(pb(repo, "unit", "open", "--type", "chore", "--slug", "x").code, 0);
    writeFileSync(join(repo.dir, "fake.mjs"), "process.exit(0);\n");
    git(repo, "add", "fake.mjs");
    git(repo, "commit", "-q", "-m", "first task");
    const own = git(repo, "rev-parse", "HEAD");
    const unit = readUnit(repo);
    writeUnit(repo, { ...unit, tasks: [taskRecord(own)], commits: [own] });
    git(repo, "config", `branch.${unit.branch}.mergeoptions`, "-s ours");
    pushFromSecondClone(repo, "base1.txt");

    const result = pbWithEnv(repo, AUTO, "unit", "status");

    assert.equal(result.code, 1, outputOf(result));
    assert.match(outputOf(result), /dropped its work in 1 file the unit never changed \(base1\.txt\)/);
    assert.equal(git(repo, "rev-parse", "HEAD"), own, "pb's merge is undone");
    assert.equal(readUnit(repo).baseSha, unit.baseSha);
    assert.deepEqual(readUnit(repo).baseMerges ?? [], []);
  });
});

describe("every other place that accepts the merge refuses it", () => {
  test("the restack refuses before it touches anything", () => {
    const { repo, merge } = unitWithDroppedMerge();
    writeFileSync(join(repo.dir, PLAN_PATH), PLAN.replace("#### PR: Second\n", "#### PR: Second\n\nDepends on: First\n"));

    const result = pb(repo, "unit", "rebase", "--onto", "First");

    assert.equal(result.code, 1, outputOf(result));
    assert.match(outputOf(result), /dropped its work in 1 file/);
    assert.equal(git(repo, "rev-parse", "HEAD"), merge, "nothing was touched");
    assert.equal(readUnit(repo).stackedOn, undefined);
  });

  test("the task end never ticks a task whose branch holds such a merge (a Mend that redid the merge among them)", () => {
    const repo = makeRepo({ openTask: false, remote: true });
    assert.equal(pb(repo, "unit", "open", "--type", "chore", "--slug", "x").code, 0);
    writeFileSync(join(repo.dir, "fake.mjs"), "process.exit(0);\n");
    git(repo, "add", "fake.mjs");
    git(repo, "commit", "-q", "-m", "first task");
    const own = git(repo, "rev-parse", "HEAD");
    writeUnit(repo, { ...readUnit(repo), tasks: [taskRecord(own)], commits: [own] });
    writeFileSync(join(repo.dir, ".pairingbuddy", "task.json"), JSON.stringify({ description: "Mend 1 in x: resolve the conflicts" }));
    assert.equal(pb(repo, "run", "open", "--kind", "code").code, 0);
    pushFromSecondClone(repo, "base1.txt");
    git(repo, "fetch", "-q", "origin");
    git(repo, "merge", "-q", "-s", "ours", "--no-edit", "origin/main");

    const ended = pb(repo, "task", "end");

    assert.equal(ended.code, 1, outputOf(ended));
    assert.match(outputOf(ended), /dropped its work in 1 file/);
  });

  test("the publish run never opens on it", () => {
    const { repo } = unitWithDroppedMerge({ push: true });
    writeFileSync(join(repo.dir, ".pairingbuddy", "task.json"), JSON.stringify({ description: "Publish" }));

    const opened = pb(repo, "run", "open", "--kind", "publish");

    assert.equal(opened.code, 1, outputOf(opened));
    assert.match(outputOf(opened), /dropped its work in 1 file/);
  });

  test("pb publish never pushes a branch that holds such a merge", () => {
    const unit = publishRun();
    const { repo } = unit;
    pushFromSecondClone(repo, "base1.txt");
    git(repo, "fetch", "-q", "origin");
    git(repo, "merge", "-q", "-s", "ours", "--no-edit", "origin/main");

    const { result, gh } = publishUnit(unit);

    assert.equal(result.code, 1, outputOf(result));
    assert.match(outputOf(result), /not published[\s\S]*dropped its work in 1 file/);
    assert.equal(git(repo, "ls-remote", "origin", `refs/heads/${unit.branch}`), "", "nothing was pushed");
    assert.equal(gh.calls().filter(({ argv }) => argv[0] === "pr" && argv[1] === "create").length, 0);
  });
});
