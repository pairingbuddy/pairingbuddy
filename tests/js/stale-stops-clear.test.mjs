// A stop whose cause is gone is not a question for the human. A stop is stale when the condition it records no longer
// holds at the unit's current HEAD: a red suite with a green full run (tests, lint, format, type check) recorded there, a
// check runner that could not start now running green, a commit that failed on a moved or dirty tree now clean with no
// conflict markers. Under auto pb clears a stale stop itself, records the clearing (what, at which sha, which run proved
// it) and goes on; with a human present pb status --action names the one command that clears it. With no run recorded at
// HEAD, pb's route is to run the suites there (pb test --full), never to ask.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { headOf } from "../../shared-node/checkpoint.mjs";
import { readLedger, updateLedger } from "../../shared-node/ledger.mjs";
import { parkedEntries, parkedLedgerPath } from "../../shared-node/parked.mjs";
import { ROUTES, parkedRoute, parkedWait, stepKey } from "../../shared-node/parked-view.mjs";
import { RECHECKS, staleStop } from "../../shared-node/stale-stop.mjs";
import { pb } from "./cli-repo-fixture.mjs";
import { evalGate, git, readUnitRecord } from "./publish-fixture.mjs";
import { changeUnit, ledgerFile, publishRun, statusAction, taskRecord, withPlan } from "./publishable-unit-fixture.mjs";

const AUTO = { mode: "auto", source: "permission_mode" };
const DEFAULT = { mode: "default", source: "constant" };

const OLD = "1111111111111111111111111111111111111111";
const HEAD = "2222222222222222222222222222222222222222";
const TREE = "3333333333333333333333333333333333333333";
const red = { code: "tests-red", reason: "tests-red: the full suite fails", seq: 4, why: "build test by test: the same tests still fail" };
const greenAt = (head) => ({ passed: true, head });
const redAt = (head) => ({ passed: false, head });

// ---------- the judge, pure ----------

test("a red-suite stop recorded at an older commit is stale once a green full run is recorded at HEAD", () => {
  const judged = staleStop({ held: red, stopHead: OLD, head: HEAD, headTree: TREE, suites: [redAt(OLD), greenAt(HEAD)] });

  assert.equal(judged.stale, true);
  assert.equal(judged.code, "tests-red");
  assert.equal(judged.at, HEAD, "it says at which sha the cause is gone");
  assert.match(judged.proof, /green full run/);
  assert.match(judged.proof, new RegExp(HEAD.slice(0, 12)), "it says which run proved it");
});

test("a red-suite stop still holds when the newest run at HEAD fails, and nothing is rechecked", () => {
  const judged = staleStop({ held: red, stopHead: OLD, head: HEAD, headTree: TREE, suites: [greenAt(HEAD), redAt(HEAD)] });

  assert.equal(judged.stale, false);
  assert.equal(judged.recheck, undefined);
});

test("a green run that shrank the suite proves nothing", () => {
  const judged = staleStop({ held: red, stopHead: OLD, head: HEAD, headTree: TREE, suites: [{ ...greenAt(HEAD), shrank: ["tests/a.test.js"] }] });

  assert.equal(judged.stale, false);
});

test("with no run recorded at HEAD, the route is to run the suites there, not to ask", () => {
  const judged = staleStop({ held: red, stopHead: OLD, head: HEAD, headTree: TREE, suites: [redAt(OLD)] });

  assert.equal(judged.stale, false);
  assert.equal(judged.recheck, "suite");
  assert.match(RECHECKS.suite.verb, /test --full/);
});

test("a stop recorded at HEAD itself is never rechecked or cleared on an older green run", () => {
  assert.equal(staleStop({ held: red, stopHead: HEAD, head: HEAD, headTree: TREE, suites: [greenAt(HEAD)] }).stale, false);
  assert.equal(staleStop({ held: red, stopHead: HEAD, head: HEAD, headTree: TREE, suites: [] }).recheck, undefined);
});

test("a run at another commit with HEAD's tree stands for HEAD", () => {
  const judged = staleStop({ held: red, stopHead: OLD, head: HEAD, headTree: TREE, suites: [{ passed: true, head: OLD, tree: TREE }] });

  assert.equal(judged.stale, true);
});

test("a check runner that could not start is stale once a green full run at HEAD shows it runs, on a clean tree", () => {
  const stop = { code: "check-failed", reason: "check-failed: runner could not start", seq: 2 };

  assert.equal(staleStop({ held: stop, stopHead: OLD, head: HEAD, headTree: TREE, suites: [greenAt(HEAD)], clean: true }).stale, true);
  assert.equal(staleStop({ held: stop, stopHead: OLD, head: HEAD, headTree: TREE, suites: [greenAt(HEAD)], clean: false }).stale, false, "what the proof left changed is still there");
});

test("a failed commit is stale once the tree is clean with no conflict markers, HEAD having moved since", () => {
  const stop = { code: "commit-failed", reason: "the staged paths are not the listed ones", seq: 3 };

  const judged = staleStop({ held: stop, stopHead: OLD, head: HEAD, headTree: TREE, suites: [], clean: true, marked: [] });
  assert.equal(judged.stale, true);
  assert.match(judged.proof, /clean/);
  assert.equal(staleStop({ held: stop, stopHead: OLD, head: HEAD, headTree: TREE, suites: [], clean: false, marked: [] }).stale, false, "a dirty tree still holds it");
  assert.equal(staleStop({ held: stop, stopHead: OLD, head: HEAD, headTree: TREE, suites: [], clean: true, marked: ["src/a.js"] }).stale, false, "conflict markers still hold it");
  assert.equal(staleStop({ held: stop, stopHead: HEAD, head: HEAD, headTree: TREE, suites: [], clean: true, marked: [] }).stale, false, "nothing moved since it failed");
});

test("a stop no check at HEAD can answer is never judged stale: the human's own, a refused push, tests not built", () => {
  for (const code of ["human-stopped", "blocked", "tests-not-built", "gate-off", "pb-changed", "attempt-cap", "config-cannot-run"]) {
    assert.equal(staleStop({ held: { code, reason: code, seq: 1 }, stopHead: OLD, head: HEAD, headTree: TREE, suites: [greenAt(HEAD)], clean: true, marked: [] }), null, code);
  }
});

// ---------- the parked unit's route, pure ----------

const stopped = (over = {}) => ({ id: "001-export", unit: "Export", kind: "decision", held: true, selfFault: true, failureKey: "stop:code-tdd:tests-red", offered: ["failure:stop:code-tdd:tests-red"], head: HEAD, ...over });
const stoppedLedger = (policy) => ({ policy, stop: red, needsHuman: null });
const staleJudged = { stale: true, code: "tests-red", at: HEAD, proof: `a green full run recorded at ${HEAD.slice(0, 12)}` };

test("a parked unit whose stop is stale waits on nobody, under auto and with a human present", () => {
  for (const policy of [AUTO, DEFAULT]) {
    assert.equal(parkedRoute(stopped(), stoppedLedger(policy), { stale: staleJudged })?.route, "stale-stop");
    assert.equal(parkedWait(stopped(), stoppedLedger(policy), { stale: staleJudged }), null, "nobody is asked");
  }
  assert.match(ROUTES["stale-stop"], /no longer holds/);
});

test("a parked unit whose stop needs a run at HEAD is taken up to run the suites", () => {
  const route = parkedRoute(stopped(), stoppedLedger(AUTO), { stale: { stale: false, code: "tests-red", at: HEAD, recheck: "suite" } });

  assert.equal(route?.route, "recheck");
  assert.match(ROUTES.recheck, /pb test --full/);
});

test("each is offered once per HEAD: taken up for it and back the same, the unit waits on the human", () => {
  const recheck = { stale: false, code: "tests-red", at: HEAD, recheck: "suite" };
  const tried = stopped().offered;
  assert.equal(parkedRoute(stopped({ offered: [...tried, stepKey("stale-stop", stopped(), undefined)] }), stoppedLedger(AUTO), { stale: staleJudged }), null);
  assert.equal(parkedRoute(stopped({ offered: [...tried, stepKey("recheck", stopped(), undefined)] }), stoppedLedger(AUTO), { stale: recheck }), null);
});

test("a stop that still holds at HEAD is pb's to settle under auto, and waits on the human with one present", () => {
  assert.equal(parkedRoute(stopped(), stoppedLedger(AUTO), { stale: { stale: false, code: "tests-red", at: HEAD }, unit: { tasks: [{ title: "Task A", headSha: HEAD, fullSuite: { passed: true, head: HEAD } }] } })?.route, "settle");
  assert.equal(parkedRoute(stopped(), stoppedLedger(DEFAULT), { stale: { stale: false, code: "tests-red", at: HEAD } }), null);
  assert.notEqual(parkedWait(stopped(), stoppedLedger(DEFAULT), { stale: { stale: false, code: "tests-red", at: HEAD } }), null);
});

// ---------- the CLI ----------

const PLAN_PATH = ".pairingbuddy/plan.md";
const PLAN = ["# Plan", "", "## Tasks", "", "### Tracer 1: Data", "", "#### PR: Export", "", "- [x] **Task A**", "", "  Add the export.", "", "- [ ] **Task A2**", "", "  Add the export's header.", ""].join("\n");

const json = (result) => {
  assert.equal(result.code, 0, `exit 0: ${result.stderr}${result.stdout}`);
  return JSON.parse(result.stdout);
};

// Export's run for Task A2 stopped tests-red at an older commit; a later commit fixed it, and the unit then recorded a
// green full run at its HEAD (proof "green"), a red one (proof "red"), or none (proof "none"). Then it was parked.
function parkedOnOldStop({ policy = AUTO, proof = "green" } = {}) {
  const unit = publishRun({ approve: false });
  const { repo } = unit;
  withPlan(repo, PLAN);
  changeUnit(repo, { type: "chore" });
  assert.equal(evalGate(repo).result, "needs-human");
  const stoppedAt = headOf(repo.dir);
  writeFileSync(join(repo.dir, "fix.txt"), "the fix\n");
  git(repo, "add", "fix.txt");
  git(repo, "commit", "-q", "-m", "fix: the red test");
  const head = headOf(repo.dir);
  const tasks = readUnitRecord(repo).tasks;
  if (proof !== "none") changeUnit(repo, { tasks: [...tasks, taskRecord(head, { title: "Task A2" }, undefined)].map((task, i, all) => (i === all.length - 1 ? { ...task, fullSuite: { passed: proof === "green", head } } : task)) });
  updateLedger(ledgerFile(repo), (ledger) => ({ ...ledger, kind: "code", taskType: "new_feature", task: "Task A2", plan: { path: PLAN_PATH, title: "Task A2" }, needsHuman: { gate: "G:task-end", reason: "parked for the test", seq: ledger.seq + 1, question: { question: "Approve?", header: "Task end", options: [{ label: "approve", description: "" }], multiSelect: false } } }));
  const { parked: id } = json(pb(repo, "unit", "park"));
  // What pb unit park leaves for a stop past its reruns: the stop in the run, the hold pb's own, its one retry taken.
  updateLedger(parkedLedgerPath(repo.dir, id), (ledger) => ({ ...ledger, policy, needsHuman: null, stop: { ...red, seq: ledger.seq + 1 }, stage: { ...ledger.stage, inputs: { head: stoppedAt } } }));
  const entryPath = join(repo.dir, ".pairingbuddy", "parked", id, "parked.json");
  const entry = JSON.parse(readFileSync(entryPath, "utf8"));
  writeFileSync(entryPath, JSON.stringify({ ...entry, kind: "decision", held: true, selfFault: true, failure: red.why, failureKey: "stop:code-tdd:tests-red", offered: ["failure:stop:code-tdd:tests-red"], why: `its run stopped: ${red.why}` }));
  return { ...unit, id, head, stoppedAt };
}

const clearedOf = (ledger) => ledger.stages.findLast((stage) => stage.clearedStale !== undefined)?.clearedStale;

test("under auto pb takes a parked unit with a stale stop up, and the switch clears it and records the clearing", () => {
  const { repo, id, head } = parkedOnOldStop();

  const action = statusAction(repo);

  assert.match(action, new RegExp(`unit switch ${id}\\b`), action);
  assert.doesNotMatch(action, /pb-questions/);
  assert.notEqual(readLedger(parkedLedgerPath(repo.dir, id)).stop, null, "status reads and never writes: nothing is cleared before the switch");
  json(pb(repo, "unit", "switch", id));
  const ledger = readLedger(ledgerFile(repo));
  assert.equal(ledger.stop, null, "the stale stop is cleared");
  const record = clearedOf(ledger);
  assert.equal(record?.code, "tests-red");
  assert.equal(record?.at, head, "at which sha");
  assert.match(record?.proof ?? "", new RegExp(head.slice(0, 12)), "which run proved it");
  assert.equal(record?.by, "pb");
});

test("under auto the cleared unit comes back with its stop gone and its tries afresh", () => {
  const { repo, id } = parkedOnOldStop();
  statusAction(repo);

  json(pb(repo, "unit", "switch", id));

  const ledger = readLedger(ledgerFile(repo));
  assert.equal(ledger.stop, null);
  assert.equal(clearedOf(ledger)?.code, "tests-red", "the record goes with the run");
  assert.equal(parkedEntries(repo.dir).length, 0);
  assert.doesNotMatch(statusAction(repo), /pb-questions/);
});

test("with a human present pb status --action names the one command that clears it, not a question", () => {
  const { repo, id, head } = parkedOnOldStop({ policy: DEFAULT });

  const action = statusAction(repo);

  assert.match(action, new RegExp(`unit switch ${id}\\b`), action);
  assert.doesNotMatch(action, /pb-questions/);
  assert.notEqual(readLedger(parkedLedgerPath(repo.dir, id)).stop, null, "nothing is cleared before the command runs");
  json(pb(repo, "unit", "switch", id));
  const ledger = readLedger(ledgerFile(repo));
  assert.equal(ledger.stop, null, "the command clears it");
  assert.equal(clearedOf(ledger)?.at, head);
});

test("with no run recorded at HEAD, pb takes the unit up to run the suites there, not to ask", () => {
  const { repo, id } = parkedOnOldStop({ proof: "none" });

  const action = statusAction(repo);
  assert.match(action, new RegExp(`unit switch ${id}\\b`), action);
  assert.doesNotMatch(action, /pb-questions/);
  const said = json(pb(repo, "unit", "switch", id));
  assert.match(said.next, /test --full/, JSON.stringify(said));
});

// The open unit's run stopped tests-red at an older commit, and a green full run is recorded at its HEAD since.
function openOnOldStop({ policy = AUTO } = {}) {
  const unit = publishRun({ approve: false });
  const { repo } = unit;
  const stoppedAt = headOf(repo.dir);
  writeFileSync(join(repo.dir, "fix.txt"), "the fix\n");
  git(repo, "add", "fix.txt");
  git(repo, "commit", "-q", "-m", "fix: the red test");
  const head = headOf(repo.dir);
  changeUnit(repo, { commits: [...readUnitRecord(repo).commits, head], tasks: [...readUnitRecord(repo).tasks.slice(0, -1), { ...readUnitRecord(repo).tasks.at(-1), fullSuite: { passed: true, head } }] });
  updateLedger(ledgerFile(repo), (ledger) => ({ ...ledger, policy, needsHuman: null, stop: { ...red, seq: ledger.seq + 1 }, stage: { ...ledger.stage, inputs: { head: stoppedAt } } }));
  return { ...unit, head };
}

test("under auto pb clears the open run's stale stop itself, records it and says so", () => {
  const { repo, head } = openOnOldStop();

  const answer = json(pb(repo, "status", "--action", "--json"));

  const ledger = readLedger(ledgerFile(repo));
  assert.equal(ledger.stop, null);
  assert.equal(clearedOf(ledger)?.at, head);
  assert.match(answer.action, /cause is gone/, answer.action);
});

test("with a human present the open run's stale stop names the one command that clears it", () => {
  const { repo } = openOnOldStop({ policy: DEFAULT });

  const action = statusAction(repo);

  assert.match(action, /no longer holds/, action);
  assert.match(action, /stage fail/);
  assert.notEqual(readLedger(ledgerFile(repo)).stop, null, "nothing is cleared before the command runs");
});

test("a stop the run at HEAD still shows is pb's to settle under auto: its green work goes out as a draft (progress rule 4)", () => {
  const { repo, id } = parkedOnOldStop({ proof: "red" });

  const action = statusAction(repo);
  assert.match(action, new RegExp(`unit switch ${id}\\b`), action);
  assert.match(action, /settles it itself/);
  assert.notEqual(readLedger(parkedLedgerPath(repo.dir, id)).stop, null, "the stop is not cleared: it is the doubt the draft carries");
});
