// Base first, through the real CLI: a unit's branch far behind its moved base, and a code run open with intake done and
// no commit of the task's own. pb takes the base in before the next stage, so the task never builds and tests on old code.
// The rule itself is tested with no repo in base-first.test.mjs.
import { test } from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readLedger, updateLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { env, makeRepo, pb, pushFromSecondClone } from "./cli-repo-fixture.mjs";
import { baseLedger, withIntake } from "./ledger-fixture.mjs";
import { ROOT, runGate } from "./gate-harness.mjs";
import { stageCall } from "./workflow-fixture.mjs";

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

// A chore unit with one finished task (its commit adds fake.mjs, the suite's runner), then origin/main moved on.
// run: "none" leaves no run open; "intake-done" opens a code run past intake with no commit of its own.
function staleUnitRepo({ run = "intake-done", baseFile = "newer.txt" } = {}) {
  const repo = makeRepo({ openTask: false, remote: true });
  const opened = pb(repo, "unit", "open", "--type", "chore", "--slug", "x");
  assert.equal(opened.code, 0, outputOf(opened));
  writeFileSync(join(repo.dir, "fake.mjs"), "process.exit(0);\n");
  writeFileSync(join(repo.dir, "same.txt"), "ours\n");
  git(repo, "add", "fake.mjs", "same.txt");
  git(repo, "commit", "-q", "-m", "first task");
  const own = git(repo, "rev-parse", "HEAD");
  const unit = readUnit(repo);
  const task = { title: "first", stages: [], gateSources: {}, lenses: {}, headSha: own, reportSummary: null, blocking: [], attempts: {}, lessons: [], spend: null, fullSuite: { passed: true, head: own } };
  writeFileSync(unitPath(repo), `${JSON.stringify({ ...unit, tasks: [task], commits: [own] }, null, 2)}\n`);
  const newTip = pushFromSecondClone(repo, baseFile);
  if (run === "intake-done") {
    git(repo, "fetch", "-q", "origin");
    mkdirSync(join(repo.dir, ".pairingbuddy", "run", "task", "artifacts"), { recursive: true });
    writeLedger(ledgerPath(repo), withIntake({
      ...baseLedger({ task: "second" }),
      configHash: createHash("sha256").update(readFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"))).digest("hex"),
      stage: { name: "intake", status: "done", runId: "r1", attempt: 1, startedAt: null },
      tests: { baseline: { passed: true, head: own, runs: [] } },
    }));
  }
  return { repo, own, newTip, oldBase: unit.baseSha };
}

test("status names the base take-in before the next stage while the task has no commit", () => {
  const { repo } = staleUnitRepo();

  assert.match(action(repo), /pb(\.mjs)? unit status/);
});

test("the gate holds the next stage's start until the base is taken in", async () => {
  const { repo } = staleUnitRepo();
  const start = () => runGate(stageCall(repo.dir, "code-config", { pluginRoot: ROOT, attempt: 1, task: { description: "second" } }));

  const held = JSON.parse((await start()).stdout).hookSpecificOutput;
  assert.equal(held.permissionDecision, "deny");
  assert.match(held.permissionDecisionReason, /cannot start now.*pb(\.mjs)? unit status/s);

  assert.equal(pb(repo, "unit", "status").code, 0);
  const after = await start();
  assert.doesNotMatch(after.stdout, /unit status/);
});

test("pb unit status takes the base in with a code run open and no task commit, and the stage comes next", () => {
  const { repo, own, newTip } = staleUnitRepo();

  const result = pb(repo, "unit", "status");

  assert.equal(result.code, 0, outputOf(result));
  assert.equal(isAncestor(repo, newTip), true, "the base's tip is under HEAD");
  assert.equal(readUnit(repo).baseSha, newTip, "unit.json has the new base");
  assert.equal(readUnit(repo).commits[0], own, "the unit's commit keeps its sha: the base is merged in, never rebased under it");
  const baseline = readLedger(ledgerPath(repo)).tests.baseline;
  assert.equal(baseline.head, git(repo, "rev-parse", "HEAD"), "the task's baseline is run again on the new base");
  assert.match(action(repo), /pairingbuddy:code-config/);
});

test("conflicts end the code run, which has nothing of its own yet, and hand off to the task that resolves them", () => {
  const { repo } = staleUnitRepo({ baseFile: "same.txt" });

  const result = pb(repo, "unit", "status");

  assert.equal(result.code, 0, outputOf(result));
  const out = JSON.parse(result.stdout);
  assert.deepEqual(out.conflictsLeft, ["same.txt"]);
  assert.equal(out.codeRunEnded, true);
  assert.match(out.next, /run open --kind code/);
  assert.equal(existsSync(ledgerPath(repo)), false, "the code run ended");
});

test("pb unit rebase does the same", () => {
  const { repo, newTip } = staleUnitRepo();

  const result = pb(repo, "unit", "rebase");

  assert.equal(result.code, 0, outputOf(result));
  assert.equal(isAncestor(repo, newTip), true);
});

test("once the task has a commit, pb unit rebase still takes the base in, by a merge that rewrites none of it", () => {
  const { repo, newTip } = staleUnitRepo();
  writeFileSync(join(repo.dir, "work.txt"), "work\n");
  git(repo, "add", "work.txt");
  git(repo, "commit", "-q", "-m", "task work");
  const head = git(repo, "rev-parse", "HEAD");
  updateLedger(ledgerPath(repo), (ledger) => ({ ...ledger, commits: [head] }));

  const result = pb(repo, "unit", "rebase");

  assert.equal(result.code, 0, outputOf(result));
  assert.deepEqual(git(repo, "log", "-1", "--format=%P").split(" "), [head, newTip], "the task's commit keeps its sha and the base tip is merged in");
  assert.doesNotMatch(action(repo), /pb(\.mjs)? unit status/, "nothing is left to take in");
});

test("pb run open --kind code takes the moved base in before the run's first stage", () => {
  const { repo, newTip } = staleUnitRepo({ run: "none" });
  writeFileSync(join(repo.dir, ".pairingbuddy", "task.json"), JSON.stringify({ description: "second" }));

  const result = pb(repo, "run", "open", "--kind", "code");

  assert.equal(result.code, 0, outputOf(result));
  assert.equal(isAncestor(repo, newTip), true, "the base's tip is under HEAD");
  assert.equal(readUnit(repo).baseSha, newTip);
});

test("a parked unit taken up again takes its moved base in before its next stage", () => {
  const { repo, newTip } = staleUnitRepo();
  updateLedger(ledgerPath(repo), (ledger) => ({ ...ledger, stage: { name: "code-config", status: "active", runId: "wf", attempt: 1, startedAt: null }, stop: { reason: "step-failed: a step failed", seq: 1, code: "step-failed" } }));
  const parked = pb(repo, "unit", "park");
  assert.equal(parked.code, 0, outputOf(parked));
  const id = JSON.parse(parked.stdout).parked;
  const later = pushFromSecondClone(repo, "later.txt");

  const switched = pb(repo, "unit", "switch", id);

  assert.equal(switched.code, 0, outputOf(switched));
  assert.equal(git(repo, "rev-parse", "origin/main"), later, "pb unit switch read the remote's tips");
  assert.equal(pb(repo, "stage", "fail").code, 0, "the human says go on past the stop");
  assert.match(action(repo), /pb(\.mjs)? unit status/);
  assert.equal(pb(repo, "unit", "status").code, 0);
  assert.equal(isAncestor(repo, later), true);
  assert.equal(isAncestor(repo, newTip), true);
});
