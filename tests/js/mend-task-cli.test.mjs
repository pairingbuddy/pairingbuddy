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
