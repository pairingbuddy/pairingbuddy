// pb human take-base through the real CLI: a unit's branch behind its moved base, and a code run open whose task already
// has a commit. The human merges the base in: no recorded sha changes, and the task's baseline is run again on the
// merged code. The rules themselves are tested with no repo in human-take-base.test.mjs.
import { test } from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readLedger, updateLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { env, makeRepo, pb, pushFromSecondClone } from "./cli-repo-fixture.mjs";
import { baseLedger, withIntake } from "./ledger-fixture.mjs";

const outputOf = (result) => result.stderr + result.stdout;
const unitPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "unit.json");
const ledgerPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
const readUnit = (repo) => JSON.parse(readFileSync(unitPath(repo), "utf8"));
const git = (repo, ...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
const isAncestor = (repo, sha) => {
  try {
    git(repo, "merge-base", "--is-ancestor", sha, "HEAD");
    return true;
  } catch {
    return false;
  }
};
const action = (repo) => {
  const result = pb(repo, "status", "--action");
  assert.equal(result.code, 0, outputOf(result));
  return JSON.parse(result.stdout).action;
};

// A chore unit with one finished task, a code run past intake whose task has one commit of its own, then origin/main
// moved on (baseFile: same.txt conflicts with the unit's own change to it).
function staleRunWithCommit({ baseFile = "newer.txt" } = {}) {
  const repo = makeRepo({ openTask: false, remote: true });
  assert.equal(pb(repo, "unit", "open", "--type", "chore", "--slug", "x").code, 0);
  writeFileSync(join(repo.dir, "fake.mjs"), "process.exit(0);\n");
  writeFileSync(join(repo.dir, "same.txt"), "ours\n");
  git(repo, "add", "fake.mjs", "same.txt");
  git(repo, "commit", "-q", "-m", "first task");
  const first = git(repo, "rev-parse", "HEAD");
  const unit = readUnit(repo);
  const task = { title: "first", stages: [], gateSources: {}, lenses: {}, headSha: first, reportSummary: null, blocking: [], attempts: {}, lessons: [], spend: null, fullSuite: { passed: true, head: first } };
  writeFileSync(unitPath(repo), `${JSON.stringify({ ...unit, tasks: [task], commits: [first] }, null, 2)}\n`);
  writeFileSync(join(repo.dir, "work.txt"), "work\n");
  git(repo, "add", "work.txt");
  git(repo, "commit", "-q", "-m", "second task's work");
  const own = git(repo, "rev-parse", "HEAD");
  const newTip = pushFromSecondClone(repo, baseFile);
  mkdirSync(join(repo.dir, ".pairingbuddy", "run", "task", "artifacts"), { recursive: true });
  writeLedger(ledgerPath(repo), withIntake({
    ...baseLedger({ task: "second" }),
    configHash: createHash("sha256").update(readFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"))).digest("hex"),
    stage: { name: "code-tdd", status: "done", runId: "r1", attempt: 1, startedAt: null },
    tests: { baseline: { passed: true, head: first, runs: [] } },
    commits: [own],
  }));
  return { repo, first, own, newTip };
}

test("pb human take-base merges the base in under a task with commits and keeps every recorded sha", () => {
  const { repo, first, own, newTip } = staleRunWithCommit();

  const result = pb(repo, "human", "take-base");

  assert.equal(result.code, 0, outputOf(result));
  const head = git(repo, "rev-parse", "HEAD");
  assert.equal(isAncestor(repo, newTip), true, "the base's tip is under HEAD");
  assert.equal(git(repo, "rev-parse", "HEAD^1"), own, "a merge on top of the task's commit, nothing rewritten");
  const unit = readUnit(repo);
  assert.equal(unit.baseSha, newTip);
  assert.equal(unit.commits[0], first, "the unit's recorded commit keeps its sha");
  assert.equal(unit.commits.includes(own), false, "the task's commit is still the run's, recorded at task end");
  assert.ok(unit.baseMerges.some(({ sha }) => sha === head), "the merge is recorded in baseMerges");
  const ledger = readLedger(ledgerPath(repo));
  assert.deepEqual(ledger.commits, [own], "the run keeps its commits");
  assert.equal(ledger.tests.baseline.head, head, "the task's baseline is run again on the merged code");
  assert.match(JSON.parse(result.stdout).next, /status --action/);
});

test("conflicts are left marked, the run goes on, and the next step mends them inside it", () => {
  const { repo, first } = staleRunWithCommit({ baseFile: "same.txt" });

  const result = pb(repo, "human", "take-base");

  assert.equal(result.code, 0, outputOf(result));
  const out = JSON.parse(result.stdout);
  assert.deepEqual(out.conflictsLeft, ["same.txt"]);
  assert.equal(existsSync(ledgerPath(repo)), true, "the run is not ended: its task has commits");
  assert.equal(readUnit(repo).mergeConflicts.length, 1, "the conflicts are recorded");
  assert.equal(readLedger(ledgerPath(repo)).tests.baseline.head, first, "no baseline on marked code");
  assert.match(out.next, /inside this run/);
  assert.match(action(repo), /inside this run/);

  writeFileSync(join(repo.dir, "same.txt"), "ours and theirs\n");
  git(repo, "commit", "-q", "-am", "Resolve the base merge's conflicts");
  assert.match(action(repo), /pb(\.mjs)? unit status/, "the baseline is behind the merge until pb unit status records it");
  const status = pb(repo, "unit", "status");

  assert.equal(status.code, 0, outputOf(status));
  assert.equal(readLedger(ledgerPath(repo)).tests.baseline.head, git(repo, "rev-parse", "HEAD"), "the baseline is recorded on the mended code");
  assert.doesNotMatch(action(repo), /inside this run|unit status/);
});

test("pb human take-base refuses while a stage runs and on a dirty tree, and touches nothing", () => {
  const { repo, own } = staleRunWithCommit();
  updateLedger(ledgerPath(repo), (ledger) => ({ ...ledger, stage: { ...ledger.stage, status: "active" } }));

  const running = pb(repo, "human", "take-base");

  assert.equal(running.code, 1);
  assert.match(outputOf(running), /is running/);
  updateLedger(ledgerPath(repo), (ledger) => ({ ...ledger, stage: { ...ledger.stage, status: "done" } }));
  writeFileSync(join(repo.dir, "work.txt"), "dirty\n");
  const dirty = pb(repo, "human", "take-base");
  assert.equal(dirty.code, 1);
  assert.match(outputOf(dirty), /work\.txt/);
  assert.equal(git(repo, "rev-parse", "HEAD"), own);
});
