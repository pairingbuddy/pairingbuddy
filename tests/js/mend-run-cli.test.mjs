// The run that mends a base merge's conflicts can start, through the real CLI (live, 2026-12-16: pb named a Mend code run,
// and pb run open --kind code took the base in again, met the same conflicts and ended that run at once, every time).
// The rule itself is tested with no repo in mend-run.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readLedger } from "../../shared-node/ledger.mjs";
import { env, makeRepo, pb, pushFromSecondClone } from "./cli-repo-fixture.mjs";

const outputOf = (result) => result.stderr + result.stdout;
const unitPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "unit.json");
const ledgerPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
const readUnit = (repo) => JSON.parse(readFileSync(unitPath(repo), "utf8"));
const writeUnit = (repo, unit) => writeFileSync(unitPath(repo), `${JSON.stringify(unit, null, 2)}\n`);
const git = (repo, ...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
const action = (repo) => {
  const result = pb(repo, "status", "--action");
  assert.equal(result.code, 0, outputOf(result));
  return JSON.parse(result.stdout).action;
};

// A chore unit with one finished task that changed same.txt, then origin/main changed same.txt too, and pb unit status
// (no run open) merged it in with the conflict left marked.
function unitWithMarkedConflict() {
  const repo = makeRepo({ openTask: false, remote: true });
  assert.equal(pb(repo, "unit", "open", "--type", "chore", "--slug", "x").code, 0);
  writeFileSync(join(repo.dir, "fake.mjs"), "process.exit(0);\n");
  writeFileSync(join(repo.dir, "same.txt"), "ours\n");
  git(repo, "add", "fake.mjs", "same.txt");
  git(repo, "commit", "-q", "-m", "first task");
  const own = git(repo, "rev-parse", "HEAD");
  const unit = readUnit(repo);
  const task = { title: "first", stages: [], gateSources: {}, lenses: {}, headSha: own, reportSummary: null, blocking: [], attempts: {}, lessons: [], spend: null, fullSuite: { passed: true, head: own } };
  writeUnit(repo, { ...unit, tasks: [task], commits: [own] });
  const newTip = pushFromSecondClone(repo, "same.txt");
  const status = pb(repo, "unit", "status");
  assert.equal(status.code, 0, outputOf(status));
  assert.deepEqual(JSON.parse(status.stdout).conflictsLeft, ["same.txt"]);
  return { repo, newTip, oldBase: unit.baseSha };
}

test("no full suite runs on the conflict-marked code a base merge left", () => {
  const { repo } = unitWithMarkedConflict();

  assert.equal(readUnit(repo).rebaseSuite, undefined, "the suite never ran on marked code");
});

test("the code run opened to mend the conflicts starts, mends them, and the unit records the base it holds", () => {
  const { repo, newTip, oldBase } = unitWithMarkedConflict();
  // As live: the unit's record still names the old base (the suite on marked code hung, and its write never came).
  writeUnit(repo, { ...readUnit(repo), baseSha: oldBase });
  const merged = git(repo, "rev-parse", "HEAD");
  assert.match(action(repo), /run open --kind code/);
  writeFileSync(join(repo.dir, ".pairingbuddy", "task.json"), JSON.stringify({ description: "Mend 1: resolve the conflicts" }));

  const opened = pb(repo, "run", "open", "--kind", "code");

  assert.equal(opened.code, 0, outputOf(opened));
  assert.equal(existsSync(ledgerPath(repo)), true, "the mend run stands");
  assert.notEqual(JSON.parse(opened.stdout).baseFirst?.codeRunEnded, true);
  assert.equal(git(repo, "rev-parse", "HEAD"), merged, "nothing more was merged onto the marked code");
  assert.match(action(repo), /inside this run/);

  writeFileSync(join(repo.dir, "same.txt"), "ours and theirs\n");
  git(repo, "commit", "-q", "-am", "Resolve the base merge's conflicts");
  const mend = git(repo, "rev-parse", "HEAD");
  assert.match(action(repo), /pb(\.mjs)? unit status/);
  const status = pb(repo, "unit", "status");

  assert.equal(status.code, 0, outputOf(status));
  assert.equal(readUnit(repo).baseSha, newTip, "the unit records the base it holds");
  assert.deepEqual(readLedger(ledgerPath(repo)).commits, [mend], "the mend is the run's own commit");
  assert.equal(readUnit(repo).commits.includes(mend), false, "not taken for a human's commit");
  assert.doesNotMatch(action(repo), /inside this run|unit status|run open/);
});

test("a base that moves again is not merged onto the marked code: every take-in waits for the mend", () => {
  const { repo } = unitWithMarkedConflict();
  pushFromSecondClone(repo, "later.txt");
  const merged = git(repo, "rev-parse", "HEAD");
  writeFileSync(join(repo.dir, ".pairingbuddy", "task.json"), JSON.stringify({ description: "Mend 1: resolve the conflicts" }));

  const opened = pb(repo, "run", "open", "--kind", "code");
  const status = pb(repo, "unit", "status");
  const rebase = pb(repo, "unit", "rebase");
  const takeBase = pb(repo, "human", "take-base");

  assert.equal(opened.code, 0, outputOf(opened));
  assert.equal(status.code, 0, outputOf(status));
  assert.equal(JSON.parse(status.stdout).status, "held");
  assert.equal(rebase.code, 1);
  assert.match(outputOf(rebase), /still marked in same\.txt/);
  assert.equal(takeBase.code, 1);
  assert.match(outputOf(takeBase), /still marked in same\.txt/);
  assert.equal(git(repo, "rev-parse", "HEAD"), merged, "nothing was merged onto the marked code");
  assert.equal(existsSync(ledgerPath(repo)), true, "the mend run stands");
  assert.match(action(repo), /inside this run/);
});

test("no suite runs on the marked code inside the mend run either: pb test refuses and names the mend", () => {
  const { repo } = unitWithMarkedConflict();
  writeFileSync(join(repo.dir, ".pairingbuddy", "task.json"), JSON.stringify({ description: "Mend 1: resolve the conflicts" }));
  assert.equal(pb(repo, "run", "open", "--kind", "code").code, 0);

  const full = pb(repo, "test", "--full");
  const baseline = pb(repo, "test", "--baseline");

  for (const result of [full, baseline]) {
    assert.equal(result.code, 1);
    assert.match(outputOf(result), /still marked in same\.txt[\s\S]*status --action/);
  }
  assert.equal(readLedger(ledgerPath(repo)).tests?.full, undefined, "no suite record on marked code");
});
