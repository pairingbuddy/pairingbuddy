// The two live bugs of 2026-12-16 through the real CLI, over real git. The rules are tested with no repo in run-task.test.mjs
// (every run kind, every way to run open), mend-run.test.mjs (the mend's steps) and pushed-take-in.test.mjs (no rebase of
// a pushed branch).
// - After pb unit switch, a code run for a unit whose next step was pb's Mend took another unit's publish text from
//   task.json.
// - A pushed unit whose mend was committed was told to run pb unit rebase, which would rewrite its pushed history.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readLedger, updateLedger } from "../../shared-node/ledger.mjs";
import { env, makeRepo, pb, pushFromSecondClone } from "./cli-repo-fixture.mjs";

const outputOf = (result) => result.stderr + result.stdout;
const pbDir = (repo) => join(repo.dir, ".pairingbuddy");
const unitPath = (repo) => join(pbDir(repo), "run", "unit.json");
const ledgerPath = (repo) => join(pbDir(repo), "run", "task", "ledger.json");
const taskJsonPath = (repo) => join(pbDir(repo), "task.json");
const readUnit = (repo) => JSON.parse(readFileSync(unitPath(repo), "utf8"));
const writeUnit = (repo, unit) => writeFileSync(unitPath(repo), `${JSON.stringify(unit, null, 2)}\n`);
const git = (repo, ...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
const ok = (result) => {
  assert.equal(result.code, 0, outputOf(result));
  return JSON.parse(result.stdout);
};

// A chore unit (no plan) with one finished task that changed same.txt; origin/main then changed same.txt too, and pb unit
// status merged it in with the conflict left marked.
function unitWithMarkedConflict() {
  const repo = makeRepo({ openTask: false, remote: true });
  ok(pb(repo, "unit", "open", "--type", "chore", "--slug", "x"));
  writeFileSync(join(repo.dir, "fake.mjs"), "process.exit(0);\n");
  writeFileSync(join(repo.dir, "same.txt"), "ours\n");
  git(repo, "add", "fake.mjs", "same.txt");
  git(repo, "commit", "-q", "-m", "first task");
  const own = git(repo, "rev-parse", "HEAD");
  const task = { title: "first", stages: [], gateSources: {}, lenses: {}, headSha: own, reportSummary: null, blocking: [], attempts: {}, lessons: [], spend: null, fullSuite: { passed: true, head: own } };
  writeUnit(repo, { ...readUnit(repo), tasks: [task], commits: [own] });
  pushFromSecondClone(repo, "same.txt");
  assert.deepEqual(ok(pb(repo, "unit", "status")).conflictsLeft, ["same.txt"]);
  return { repo, branch: readUnit(repo).branch, merge: git(repo, "rev-parse", "HEAD") };
}

test("a code run reached by pb unit switch takes the unit's Mend from its record, never the task.json another unit left", () => {
  const { repo, branch, merge } = unitWithMarkedConflict();
  const parked = ok(pb(repo, "unit", "park")).parked;
  git(repo, "switch", "-q", "main");
  ok(pb(repo, "unit", "open", "--type", "chore", "--slug", "other"));
  const otherTask = { description: "Publish T9b Many explorations" };
  writeFileSync(taskJsonPath(repo), JSON.stringify(otherTask));

  const switched = ok(pb(repo, "unit", "switch", parked));

  assert.equal(existsSync(taskJsonPath(repo)), false, "the other unit's task.json went with it");
  const otherParked = join(pbDir(repo), "parked", switched.setAside, ".pairingbuddy", "task.json");
  assert.deepEqual(JSON.parse(readFileSync(otherParked, "utf8")), otherTask, "and comes back with it");
  writeFileSync(taskJsonPath(repo), JSON.stringify(otherTask));

  ok(pb(repo, "run", "open", "--kind", "code"));

  const mend = `Mend 1 in ${branch}: resolve the conflicts the merge of origin/main left at ${merge.slice(0, 7)}`;
  const ledger = readLedger(ledgerPath(repo));
  assert.equal(ledger.task.split("\n\n")[0], mend, "the run's task is the unit's Mend");
  assert.equal(JSON.parse(readFileSync(taskJsonPath(repo), "utf8")).description, mend, "task.json says the run's own task");
  assert.equal(JSON.parse(readFileSync(taskJsonPath(repo), "utf8")).run_id, ledger.runId);

  // A run an older pb opened on the other unit's text is set right by pb run retask, never by rewriting task.json.
  updateLedger(ledgerPath(repo), (current) => ({ ...current, task: otherTask.description }));
  writeFileSync(taskJsonPath(repo), JSON.stringify({ ...otherTask, run_id: ledger.runId }));

  const retasked = ok(pb(repo, "run", "retask"));

  assert.equal(retasked.task, mend);
  assert.equal(readLedger(ledgerPath(repo)).task.split("\n\n")[0], mend);
  assert.deepEqual(JSON.parse(readFileSync(taskJsonPath(repo), "utf8")), { description: mend, context: ledger.task.split("\n\n")[1], run_id: ledger.runId });
});

test("a pushed unit's mend is committed and recorded by pb unit status, and the moved base comes in by a merge, never a rebase", () => {
  const { repo, branch, merge } = unitWithMarkedConflict();
  git(repo, "push", "-q", "origin", branch);
  const own = readUnit(repo).commits[0];
  ok(pb(repo, "run", "open", "--kind", "code"));
  const action = () => ok(pb(repo, "status", "--action")).action;
  assert.match(action(), /inside this run/);
  assert.doesNotMatch(action(), /git commit/, "no step asks the session for a commit the run's agents cannot make");

  writeFileSync(join(repo.dir, "same.txt"), "ours and theirs\n");
  assert.match(action(), /resolved and not committed[\s\S]*unit status/);
  const newTip = pushFromSecondClone(repo, "later.txt");

  const status = pb(repo, "unit", "status");

  assert.equal(status.code, 0, outputOf(status));
  assert.doesNotMatch(outputOf(status), /unit rebase|git rebase/);
  const mend = git(repo, "rev-parse", "HEAD^1");
  assert.match(git(repo, "log", "-1", "--format=%s", mend), /^fix: Resolve the conflicts the base merge left at /);
  assert.deepEqual(readLedger(ledgerPath(repo)).commits, [mend], "the mend is the run's own commit");
  for (const sha of [own, merge, mend, newTip]) assert.equal(git(repo, "merge-base", "--is-ancestor", sha, "HEAD"), "", `${sha} kept: nothing was rewritten`);
  assert.equal(readUnit(repo).baseSha, newTip);
  assert.equal(git(repo, "status", "--porcelain"), "");
  assert.doesNotMatch(action(), /unit status|rebase/);
});

// Live: the unit deleted a file the base changed, the session resolved the modify/delete conflict with git rm, and pb's
// commit of the resolution failed on git add of the path the deletion had already staged.
test("a modify/delete conflict resolved by git rm is committed by pb unit status, the file gone in the commit", () => {
  const repo = makeRepo({ openTask: false, remote: true });
  ok(pb(repo, "unit", "open", "--type", "chore", "--slug", "x"));
  writeFileSync(join(repo.dir, "fake.mjs"), "process.exit(0);\n");
  git(repo, "add", "fake.mjs");
  git(repo, "rm", "-q", "a.txt");
  git(repo, "commit", "-q", "-m", "first task");
  const own = git(repo, "rev-parse", "HEAD");
  const task = { title: "first", stages: [], gateSources: {}, lenses: {}, headSha: own, reportSummary: null, blocking: [], attempts: {}, lessons: [], spend: null, fullSuite: { passed: true, head: own } };
  writeUnit(repo, { ...readUnit(repo), tasks: [task], commits: [own] });
  pushFromSecondClone(repo, "a.txt", "theirs\n");
  assert.deepEqual(ok(pb(repo, "unit", "status")).conflictsLeft, ["a.txt"]);
  ok(pb(repo, "run", "open", "--kind", "code"));
  git(repo, "rm", "-q", "a.txt");

  const status = pb(repo, "unit", "status");

  assert.equal(status.code, 0, outputOf(status));
  assert.match(git(repo, "log", "-1", "--format=%s"), /^fix: Resolve the conflicts the base merge left at /);
  assert.equal(git(repo, "ls-tree", "--name-only", "HEAD", "--", "a.txt"), "", "the file is gone in the commit");
  assert.equal(git(repo, "status", "--porcelain"), "");
});

// Live, 2026-12-16 (unit #159): a mend run that opened on a stale text, had its mend committed by pb unit status, and
// finished intake on the stale text, sat at G:type asking the human, and pb run retask refused with no way out it could run.
function staleRunAtGType() {
  const { repo, branch, merge } = unitWithMarkedConflict();
  ok(pb(repo, "run", "open", "--kind", "code"));
  writeFileSync(join(repo.dir, "same.txt"), "ours and theirs\n");
  ok(pb(repo, "unit", "status"));
  const mendCommit = git(repo, "rev-parse", "HEAD");
  const stale = "Publish T9b Many explorations";
  updateLedger(ledgerPath(repo), (ledger) => ({
    ...ledger, task: stale,
    stage: { name: "intake", status: "done", runId: "wf-1", attempt: 1, startedAt: new Date().toISOString() },
    stages: [{ name: "intake", status: "done" }],
    needsHuman: { gate: "G:type", reason: "the classifier was unsure", seq: ledger.seq + 1 },
  }));
  writeUnit(repo, { ...readUnit(repo), questions: [{ gate: "G:type", task: stale, step: "classify", ambiguity: "is this a feature?" }] });
  const mend = `Mend 1 in ${branch}: resolve the conflicts the merge of origin/main left at ${merge.slice(0, 7)}`;
  return { repo, mendCommit, mend };
}

test("a run whose intake and G:type judged only a stale text takes the named step and starts again at intake, its mend kept", () => {
  const { repo, mendCommit, mend } = staleRunAtGType();
  assert.deepEqual(readLedger(ledgerPath(repo)).commits, [mendCommit], "the mend is the run's own commit");

  const retasked = ok(pb(repo, "run", "retask"));

  assert.equal(retasked.task, mend);
  const ledger = readLedger(ledgerPath(repo));
  assert.equal(ledger.task.split("\n\n")[0], mend);
  assert.equal(ledger.needsHuman, null, "the G:type question on the stale text is gone");
  assert.deepEqual(ledger.stages, [{ name: "intake", status: "redo" }], "intake runs again on the right text");
  assert.deepEqual(ledger.commits, [mendCommit]);
  assert.deepEqual(readUnit(repo).questions, [], "the question queued on the stale text is gone");
  assert.match(ok(pb(repo, "status", "--action")).action, /intake/);
});

test("a run that did work on its stale task is refused a retask and ends with pb run end, its commits kept for the unit", () => {
  const { repo, mendCommit, mend } = staleRunAtGType();
  writeFileSync(join(repo.dir, "work.txt"), "work\n");
  git(repo, "add", "work.txt");
  git(repo, "commit", "-q", "-m", "work on the stale task");
  const work = git(repo, "rev-parse", "HEAD");
  updateLedger(ledgerPath(repo), (ledger) => ({ ...ledger, needsHuman: null, gates: { "G:type": { source: "auto", answer: "approve" } }, stages: [...ledger.stages, { name: "code-tdd", status: "done" }], stage: { ...ledger.stage, name: "code-tdd" }, commits: [...ledger.commits, work] }));

  const refused = pb(repo, "run", "retask");

  assert.notEqual(refused.code, 0);
  assert.match(outputOf(refused), /already did work[\s\S]*pb\.mjs run end/);
  const runId = readLedger(ledgerPath(repo)).runId;

  const ended = ok(pb(repo, "run", "end"));

  assert.deepEqual(ended.keptCommits, [mendCommit, work]);
  assert.equal(existsSync(join(pbDir(repo), "run", "task")), false, "the run is over");
  assert.equal(existsSync(taskJsonPath(repo)), false, "its stamped task.json went with it, so the next run open is not refused");
  assert.ok(existsSync(join(pbDir(repo), "reports", "runs", runId, "kept.json")), "the ended run is kept for the task's report");
  assert.deepEqual(readUnit(repo).commits.slice(-2), [mendCommit, work], "its commits join the unit, so they go out with it");
  assert.equal(git(repo, "rev-parse", "HEAD"), work, "nothing on the branch was touched");

  ok(pb(repo, "run", "open", "--kind", "code"));
  assert.equal(readLedger(ledgerPath(repo)).task.split("\n\n")[0], mend, "the next run opens on the named step");
});

test("pb run end refuses while a stage runs and names pb stage fail", () => {
  const { repo } = staleRunAtGType();
  updateLedger(ledgerPath(repo), (ledger) => ({ ...ledger, needsHuman: null, stage: { ...ledger.stage, status: "active" } }));
  const refused = pb(repo, "run", "end");
  assert.notEqual(refused.code, 0);
  assert.match(outputOf(refused), /pb\.mjs stage fail/);
  assert.ok(existsSync(join(pbDir(repo), "run", "task")));
});
