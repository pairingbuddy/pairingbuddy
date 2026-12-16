// The light route through the real CLI, over real git (the rule: light-mend.test.mjs). A Mend whose conflict is prose only
// opens on it: the session resolves the markers inside the run, pb commits them, and the only stage is the final check.
// A code conflict opens on the full route. A red suite at the final check hands the task to the full route.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readLedger, updateLedger } from "../../shared-node/ledger.mjs";
import { env, makeRepo, pb, pushFromSecondClone } from "./cli-repo-fixture.mjs";

const outputOf = (result) => result.stderr + result.stdout;
const unitPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "unit.json");
const ledgerPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
const readUnit = (repo) => JSON.parse(readFileSync(unitPath(repo), "utf8"));
const git = (repo, ...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
const ok = (result) => {
  assert.equal(result.code, 0, outputOf(result));
  return JSON.parse(result.stdout);
};
const action = (repo) => ok(pb(repo, "status", "--action")).action;

// A chore unit with one finished task that wrote `file`; origin/main then wrote it too, and pb unit status merged it in
// with the conflict left marked.
function unitWithConflictIn(file) {
  const repo = makeRepo({ openTask: false, remote: true });
  ok(pb(repo, "unit", "open", "--type", "chore", "--slug", "x"));
  writeFileSync(join(repo.dir, "fake.mjs"), "process.exit(0);\n");
  writeFileSync(join(repo.dir, file), "ours\n");
  git(repo, "add", "fake.mjs", file);
  git(repo, "commit", "-q", "-m", "first task");
  const own = git(repo, "rev-parse", "HEAD");
  const task = { title: "first", stages: [], gateSources: {}, lenses: {}, headSha: own, reportSummary: null, blocking: [], attempts: {}, lessons: [], spend: null, fullSuite: { passed: true, head: own } };
  writeFileSync(unitPath(repo), `${JSON.stringify({ ...readUnit(repo), tasks: [task], commits: [own] }, null, 2)}\n`);
  pushFromSecondClone(repo, file);
  assert.deepEqual(ok(pb(repo, "unit", "status")).conflictsLeft, [file]);
  return repo;
}

test("a prose-only conflict's Mend opens on the light route: resolved in the run, committed by pb, then only the final check", () => {
  const repo = unitWithConflictIn("README.md");

  ok(pb(repo, "run", "open", "--kind", "code"));

  assert.equal(readLedger(ledgerPath(repo)).taskType, "conflict_mend");
  assert.match(action(repo), /inside this run/);
  writeFileSync(join(repo.dir, "README.md"), "ours and theirs\n");
  ok(pb(repo, "unit", "status"));
  assert.match(git(repo, "log", "-1", "--format=%s"), /^fix: Resolve the conflicts the base merge left at /);
  const next = action(repo);
  assert.match(next, /mend-safety-net/, next);
  assert.doesNotMatch(next, /intake|code-scenarios|code-tdd/, next);
});

test("a code conflict's Mend keeps the full route: intake types it", () => {
  const repo = unitWithConflictIn("app.mjs");

  ok(pb(repo, "run", "open", "--kind", "code"));

  assert.equal(readLedger(ledgerPath(repo)).taskType, null);
});

test("a run no stage started yet takes the route of the merge it mends now: a newer merge with code takes the full route", () => {
  const repo = unitWithConflictIn("README.md");
  ok(pb(repo, "run", "open", "--kind", "code"));
  writeFileSync(join(repo.dir, "app.mjs"), "<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> origin/main\n");
  git(repo, "add", "app.mjs");
  git(repo, "commit", "-q", "--no-verify", "-m", "merge again with conflicts marked");
  const sha = git(repo, "rev-parse", "HEAD");
  const unit = readUnit(repo);
  writeFileSync(unitPath(repo), JSON.stringify({ ...unit, mergeConflicts: [...unit.mergeConflicts, { sha, target: "origin/main", files: ["README.md", "app.mjs"] }] }));

  pb(repo, "unit", "status");

  const ledger = readLedger(ledgerPath(repo));
  assert.match(ledger.task, new RegExp(`left at ${sha.slice(0, 7)}`));
  assert.equal(ledger.taskType, null);
});

test("a red full suite at the light route's final check hands the task to the full route, starting at intake", () => {
  const repo = unitWithConflictIn("README.md");
  ok(pb(repo, "run", "open", "--kind", "code"));
  writeFileSync(join(repo.dir, "README.md"), "ours and theirs\n");
  ok(pb(repo, "unit", "status"));
  updateLedger(ledgerPath(repo), (ledger) => ({
    ...ledger,
    stage: { name: "mend-safety-net", status: "active", runId: "wf-1", attempt: 1, startedAt: new Date().toISOString() },
    tests: { ...ledger.tests, full: { passed: false, head: git(repo, "rev-parse", "HEAD"), runs: [{ runner: "fake", exitCode: 1, failures: ["t1"] }] } },
  }));

  const back = ok(pb(repo, "stage", "back"));

  assert.equal(back.to, "intake");
  const ledger = readLedger(ledgerPath(repo));
  assert.equal(ledger.taskType, null);
  assert.equal(ledger.stage.status, "failed");
  assert.match(action(repo), /intake/);
});

test("pb stage back at the light route's final check with a green suite has nothing to send back", () => {
  const repo = unitWithConflictIn("README.md");
  ok(pb(repo, "run", "open", "--kind", "code"));
  updateLedger(ledgerPath(repo), (ledger) => ({ ...ledger, stage: { name: "mend-safety-net", status: "active", runId: "wf-1", attempt: 1, startedAt: new Date().toISOString() } }));

  const back = pb(repo, "stage", "back");

  assert.equal(back.code, 1, outputOf(back));
  assert.equal(readLedger(ledgerPath(repo)).taskType, "conflict_mend");
});
