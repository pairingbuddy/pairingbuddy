// The unit end has a way on from every state that is not the human's decision. A publish run that nothing is running in
// (its draft done, its approval given or not) gives way to a task when the unit needs one: an answer the human gave, a
// task added to the plan, a full suite that fails at HEAD. pb plan next ends that publish run (keeping it for the report),
// keeps the unit, and names the task; once the task ends, a new publish run drafts and asks again. pb status --action names
// that way, the base to bring in, or a stale approval to ask again, and never a verb that would refuse (T11w, 2026-12-12:
// a Rework answer, a failed suite after a base merge and a stale approval, each with no way on).
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { headOf } from "../../shared-node/checkpoint.mjs";
import { readLedger, updateLedger } from "../../shared-node/ledger.mjs";
import { pb, pushFromSecondClone } from "./cli-repo-fixture.mjs";
import { GATE, git, readUnitRecord } from "./publish-fixture.mjs";
import { changeUnit, ledgerFile, planFile, publishRun, runDirOf, statusAction, taskDirOf, withPlan } from "./publishable-unit-fixture.mjs";
import { withoutPaths } from "./path-words.mjs";
import { acting, gateQuestion } from "../../shared-node/gates.mjs";
import { stageArgs } from "../../shared-node/stage-args.mjs";

const PLAN_PATH = ".pairingbuddy/plan.md";
const PUBLISH_NAMED = /Run node \S+ publish\b/;

// A publish run with its draft done and G:publish approved by the human, in a unit from a plan whose one task is done.
const PLAN = ["# Plan", "", "## Tasks", "", "### Tracer 1: Export", "", "#### PR: Export", "", "- [x] **Task A**", "", "  Add the export.", ""].join("\n");
function idlePublishRun(options = {}) {
  const unit = publishRun(options);
  withPlan(unit.repo, PLAN);
  // A chore needs no runner that selects one test, which the fixture's runner cannot: the task's run then opens.
  changeUnit(unit.repo, { type: "chore" });
  return unit;
}
const addTask = (repo, line) => writeFileSync(planFile(repo), readFileSync(planFile(repo), "utf8").replace("  Add the export.\n", `  Add the export.\n\n${line}\n`));

const keptRuns = (repo) => {
  const dir = join(repo.dir, ".pairingbuddy", "reports", "runs");
  return existsSync(dir) ? readdirSync(dir).map((id) => JSON.parse(readFileSync(join(dir, id, "ledger.json"), "utf8"))) : [];
};

const ANSWERED = { gate: "session", task: "Task A", step: "the session", ambiguity: "Should the export also write JSON?", answer: "Rework: write JSON too", answeredAt: "2026-12-12T10:00:00.000Z" };

function json(result) {
  assert.equal(result.code, 0, `${result.stderr}${result.stdout}`);
  return JSON.parse(result.stdout);
}

// pb plan next in an idle publish run that the unit has outgrown: the run ends, is kept, the unit stays, the task is next.
function assertTaskNext(repo, titlePattern) {
  const next = json(pb(repo, "plan", "next", PLAN_PATH));
  assert.match(next.next?.title ?? "", titlePattern, JSON.stringify(next));
  assert.equal(existsSync(ledgerFile(repo)), false, "the idle publish run ended");
  assert.ok(keptRuns(repo).some((ledger) => ledger.kind === "publish"), "the publish run is kept for the report");
  assert.ok(existsSync(join(runDirOf(repo), "unit.json")), "the unit stays open");
  const opened = pb(repo, "run", "open", "--kind", "code", "--plan", PLAN_PATH);
  assert.equal(opened.code, 0, `the task's run opens: ${opened.stderr}`);
}

// ---------- a Rework answer while the publish run is open ----------

test("a Rework answer during an idle publish run: status names plan next, publish refuses, settle and plan next run the rework", () => {
  const { repo } = idlePublishRun();
  changeUnit(repo, { questions: [ANSWERED] });
  const action = statusAction(repo);
  assert.match(action, /plan next/, action);
  assert.doesNotMatch(action, PUBLISH_NAMED, action);
  const published = pb(repo, "publish");
  assert.notEqual(published.code, 0, "pb publish never publishes past an answer the human gave");
  assert.match(published.stderr, /answer/i);
  const listed = json(pb(repo, "plan", "next", PLAN_PATH));
  assert.deepEqual(listed.answered.map(({ n }) => n), [1], "plan next lists the answer to settle while the publish run is open");
  const settled = json(pb(repo, "question", "settle", "1", "--rework"));
  assert.equal(settled.settled, "rework");
  assertTaskNext(repo, /^Rework 1 in Export/);
});

// The human's Rework is always run (T11w, 2026-12-18: a G:publish answer on a fix unit with no name or plan was told to
// --keep, and --rework refused). One rule for every gate: the answer decides the verb, and a unit with no plan runs it as
// its own next task on its branch, as it runs a Mend.
test("a Rework answer in a publish run whose unit has no name or plan: status never says --keep, and the rework runs in the unit", () => {
  const { repo } = idlePublishRun();
  changeUnit(repo, { unit: null, plan: null, questions: [{ ...ANSWERED, gate: "G:publish" }] });
  const action = statusAction(repo);
  assert.doesNotMatch(action, /--keep/, action);
  assert.match(action, /question settle 1 --rework/, action);
  const settled = json(pb(repo, "question", "settle", "1", "--keep"));
  assert.equal(settled.settled, "rework", "the answer decides the verb, never the session");
  assert.equal(existsSync(ledgerFile(repo)), false, "the idle publish run ended");
  assert.match(statusAction(repo), /run open --kind code/);
  json(pb(repo, "run", "open", "--kind", "code"));
  assert.match(JSON.parse(readFileSync(ledgerFile(repo), "utf8")).task, new RegExp(`^${settled.task.replace(/[?]/g, "\\?")}\\n\\n[\\s\\S]*write JSON too`));
});

// A human's answer that asks pb to act always runs (T8c Task 121, 2026-12-18: "Run them before the PR" for the live smoke
// was settled as keep and pr-draft came next; #274 the same for Rework). One rule for the family: the option a question
// offers carries its act in data, and settling queues that act whatever verb the session gives.
const FAMILY = [
  ["reworking a finding", { step: "a reviewer", ambiguity: "Task A left a finding only you decide. Should it be reworked?", ...acting("Rework them in this unit", "Leave them as they are", { does: "rework" }) }, "rework", /Rework 1 in Export/],
];
for (const [what, doubt, verb, queued] of FAMILY) {
  test(`an answer that picks the option for ${what}: pb never offers only --keep for it, and settling with --keep still queues it`, () => {
    const { repo } = idlePublishRun();
    const { act, ...asked } = doubt;
    changeUnit(repo, { questions: [{ gate: "G:task-end", task: "Task A", ...asked, act, answer: doubt.options[0], answeredAt: ANSWERED.answeredAt }] });
    const listed = json(pb(repo, "plan", "next", PLAN_PATH));
    assert.match(listed.answered[0].settle, new RegExp(`question settle 1 --${verb}$`), JSON.stringify(listed));
    const settled = json(pb(repo, "question", "settle", "1", "--keep"));
    assert.equal(settled.settled, verb, "the answer decides the verb, never the session");
    const next = JSON.stringify(json(pb(repo, "plan", "next", PLAN_PATH)).next);
    assert.match(next, queued, "the act is the unit's next step");
  });
}

// pb runs every final check it can and asks the human only for what needs a person ("Can I just spin it up locally and
// test?"). The family: a check with a command runs before pr-draft with no question and its result reaches the draft; a
// failed one is a doubt pb keeps at G:publish; one that needs a person, or one pb could not run, lands in the draft's How to test
// locally and is a line at G:publish, and nothing asks before the pull request.
// A Mend task record an older pb wrote holds its Goal paragraph as checks for a person: they are no checks by today's rule,
// so the publish run never names a final-check run for them (and never names one it could not clear).
test("a stored Mend record whose only final checks are its Goal paragraph's names no final-check run", () => {
  const goal = "**Goal:** Resolve each conflict. Keep both sides' intent (no `git checkout --ours`, no merge made again with `-s ours`).";
  const why = "it is not one of the project's configured commands, so pb does not run it unattended";
  const finalChecks = [{ id: "check-1", description: goal, command: "git checkout --ours", why, person: true }, { id: "check-2", description: goal, command: "-s ours", why, person: true }];
  const { repo } = idlePublishRun();
  changeUnit(repo, { tasks: readUnitRecord(repo).tasks.map((record) => ({ ...record, finalChecks })) });

  assert.doesNotMatch(statusAction(repo), /final-check run/);
});

test("final checks before pr-draft: pb runs each with a command and asks nothing; one that needs a person goes to the draft's How to test locally", () => {
  const finalChecks = [
    { id: "boots", description: "Docker stack boots", command: "true" },
    { id: "cap", description: "Cost cap holds", command: "exit 3" },
    { id: "live", description: "S1 passes against the paid model", command: "node smoke.mjs S1", why: "about $2", person: true },
    { id: "gone", description: "The CLI prints its help", command: "pb-no-such-tool --help" },
  ];
  const { repo } = idlePublishRun();
  changeUnit(repo, { tasks: readUnitRecord(repo).tasks.map((record) => ({ ...record, finalChecks })) });
  assert.match(statusAction(repo), /final-check run/, "pb runs them with no question");
  assert.deepEqual(readUnitRecord(repo).questions ?? [], [], "nothing asks before the checks run");

  const ran = json(pb(repo, "final-check", "run"));

  assert.deepEqual(ran.ran.map(({ result }) => result), ["pass", "fail", "not run", "not run"]);
  const unit = readUnitRecord(repo);
  assert.deepEqual(unit.questions.map(({ gate, ambiguity }) => [gate, /Cost cap holds/.test(ambiguity)]), [["G:publish", true]], "only the failed check asks, at G:publish");
  assert.equal(unit.questions.some(({ kind }) => kind === "note"), false, "a check for a person holds nothing");
  assert.doesNotMatch(statusAction(repo), /final-check run/, "the checks ran once");
  const ledger = readLedger(ledgerFile(repo));
  const draft = stageArgs({ ...ledger, stage: { name: "pr-draft", status: "active", attempt: 1 } }, repo.dir, repo.dir).task.description;
  assert.match(draft, /Docker stack boots: pass/, "the draft is told what ran");
  assert.match(draft, /How to test locally[^\n]*\n- S1 passes against the paid model: `node smoke\.mjs S1` \(needs a person: about \$2\)\n- The CLI prints its help: `pb-no-such-tool --help`/);
  const { question } = gateQuestion(GATE, { reason: "the publish policy asks", facts: { title: "feat: export", finalChecks: ledger.finalChecks } });
  assert.match(question, /S1 passes against the paid model/, "G:publish notes the check a person runs");
});

// A final check that brings the stack up runs as pb's setup does (setupEnv): under the compose project pb named for the
// worktree and the config's setup_env, so it shares pb's stack and the ports setup_env gave it.
test("final checks run under the config's setup_env, as the setup does", () => {
  const { repo } = idlePublishRun();
  const configPath = join(repo.dir, ".pairingbuddy", "test-config.json");
  writeFileSync(configPath, JSON.stringify({ ...JSON.parse(readFileSync(configPath, "utf8")), setup_env: { WIDGET_PORT: "15432" } }));
  changeUnit(repo, { tasks: readUnitRecord(repo).tasks.map((record) => ({ ...record, finalChecks: [{ id: "orders-up", description: "The orders stack starts on its port", command: 'test "$WIDGET_PORT" = 15432' }] })) });

  const ran = json(pb(repo, "final-check", "run"));

  assert.deepEqual(ran.ran.map(({ result }) => result), ["pass"]);
});

// A final check's pass is a fact of the tree and inputs it ran on (Progress rule 3): a new publish run of the same unit keeps
// it and never runs it again, and a failure no code change is declared to fix is a doubt pb keeps, so the publish goes on.
// Live: each new publish run reran every check, and a failure of the machine was answered "Rework it in this unit".
test("final checks before pr-draft: a new publish run keeps a pass that stands, and a failure is kept, not reworked", () => {
  const { repo } = idlePublishRun();
  changeUnit(repo, { tasks: readUnitRecord(repo).tasks.map((record) => ({ ...record, finalChecks: [{ id: "orders-up", description: "The orders stack starts", command: "echo ran >> .pairingbuddy/orders-runs.txt" }, { id: "registry", description: "The widget image pulls", command: "exit 1" }] })) });
  const runs = () => readFileSync(join(repo.dir, ".pairingbuddy", "orders-runs.txt"), "utf8").split("\n").filter(Boolean).length;

  json(pb(repo, "final-check", "run"));
  assert.deepEqual(readUnitRecord(repo).questions.map(({ settled, answeredBy }) => [settled, answeredBy]), [["keep", "pb"]], "the failure is kept by pb at once");
  assert.doesNotMatch(statusAction(repo), /question settle|final-check run/, "nothing waits on it");
  updateLedger(ledgerFile(repo), ({ finalChecks: _ran, ...ledger }) => ledger);
  const again = json(pb(repo, "final-check", "run"));

  assert.deepEqual(again.ran.map(({ description, result }) => [description, result]), [["The orders stack starts", "pass"], ["The widget image pulls", "fail"]]);
  assert.equal(runs(), 1, "the pass that stands is kept, not run again");
  writeFileSync(join(repo.dir, "orders.txt"), "moved\n");
  updateLedger(ledgerFile(repo), ({ finalChecks: _ran, ...ledger }) => ledger);
  json(pb(repo, "final-check", "run"));
  assert.equal(runs(), 2, "a moved tree runs it again");
});

// A rework that replaced a task's final check with its own: the old check fails (a port clash in the live run), and running
// it failed the publish and queued the same rework again. It is retired: kept in the record, never run, and no question.
test("final checks before pr-draft: a check a later task replaced is retired, never run, and asks nothing", () => {
  const { repo } = idlePublishRun();
  const [first] = readUnitRecord(repo).tasks;
  changeUnit(repo, { tasks: [{ ...first, finalChecks: [{ id: "stack-up", description: "The stack starts", command: "exit 1" }] }, { ...first, title: "Rework 1 in Export: run the stack on its own ports", finalChecks: [{ id: "stack-up-fresh", description: "The stack starts on its own ports", command: "true", replaces: "stack-up" }] }] });

  const ran = json(pb(repo, "final-check", "run"));

  assert.deepEqual(ran.ran.map(({ description, result }) => [description, result]), [["The stack starts on its own ports", "pass"]]);
  assert.deepEqual(ran.retired, [{ id: "1.stack-up", by: "2.stack-up-fresh" }]);
  assert.deepEqual(readUnitRecord(repo).questions ?? [], [], "a retired check asks nothing");
  assert.equal(readUnitRecord(repo).tasks[0].finalChecks[0].id, "stack-up", "the retired check stays in the record");
  assert.doesNotMatch(statusAction(repo), /final-check run/, "nothing is left to run");
});

test("a fourth Rework answer still adds its task: each one is the human's own request", () => {
  const { repo } = idlePublishRun();
  const reworked = [1, 2, 3].map((k) => ({ ...ANSWERED, ambiguity: `Earlier question ${k}?`, settled: "rework", rework: `Rework ${k} in Export: Earlier question ${k}?` }));
  changeUnit(repo, { questions: [...reworked, ANSWERED] });
  const settled = json(pb(repo, "question", "settle", "4", "--rework"));
  assert.match(settled.task, /^Rework 4 in Export/);
});

test("approving G:publish keeps an answer the session has not settled, so it is never published past", () => {
  const { repo } = idlePublishRun({ approve: false });
  changeUnit(repo, { questions: [ANSWERED, { gate: "session", task: "Task A", step: "the session", ambiguity: "An open doubt?" }] });
  const evaluated = json(pb(repo, "gate", "eval"));
  if (evaluated.result === "needs-human") assert.equal(pb(repo, "human", "approve", GATE).code, 0);
  const kept = readUnitRecord(repo).questions ?? [];
  assert.deepEqual(kept.map(({ ambiguity }) => ambiguity), [ANSWERED.ambiguity], "the answered, unsettled question stays");
});

// ---------- the unit needs another task ----------

test("an agent task added to the unit's plan during the publish run: status names plan next, and plan next runs it", () => {
  const { repo } = idlePublishRun();
  addTask(repo, "- [ ] **Task B**");
  const action = statusAction(repo);
  assert.match(action, /plan next/, action);
  assert.doesNotMatch(action, PUBLISH_NAMED, action);
  assertTaskNext(repo, /^Task B$/);
});

test("a [HUMAN] task added to the unit's plan during the publish run is the human's: status says so and names no verb that refuses", () => {
  const { repo } = idlePublishRun();
  addTask(repo, "- [ ] **[HUMAN] Check the CSV by hand**");
  const action = statusAction(repo);
  assert.match(action, /\[HUMAN\] Check the CSV by hand/, action);
  assert.doesNotMatch(action, PUBLISH_NAMED, action);
});

// ---------- a full suite that fails at HEAD ----------

const failedAt = (head, { timedOut = false } = {}) => ({
  passed: false, head,
  failing: [{ runner: "fake", exitCode: timedOut ? null : 1, timedOut, ...(timedOut ? { limitSeconds: 900 } : {}), durationMs: 1000, failures: timedOut ? [] : ["tests/x.mjs::breaks"], excerpt: timedOut ? "" : "not ok 1 breaks" }],
});

test("a full suite that failed at HEAD after a base merge: status names plan next, which adds a task to make it pass and runs it", () => {
  const { repo } = idlePublishRun();
  changeUnit(repo, { rebaseSuite: failedAt(headOf(repo.dir)) });
  const action = statusAction(repo);
  assert.match(action, /plan next/, action);
  assert.doesNotMatch(action, PUBLISH_NAMED, action);
  assertTaskNext(repo, /^Mend 1 in Export: the full suite fails at HEAD [0-9a-f]{7}/);
  const plan = readFileSync(planFile(repo), "utf8");
  assert.match(plan, /tests\/x\.mjs::breaks/, "the task names what failed");
});

// A suite Mend brings no behaviour a failing test could be written for: it opens on the code mend route, whose safety net
// hands the red to its fixer first (mend-no-new-test.test.mjs), never on a route whose build needs a new failing test.
test("a suite Mend's run opens on the code mend route, with no intake, scenarios or build", () => {
  const { repo } = idlePublishRun();
  changeUnit(repo, { rebaseSuite: failedAt(headOf(repo.dir)) });

  assertTaskNext(repo, /^Mend 1 in Export: the full suite fails at HEAD [0-9a-f]{7}/);

  assert.equal(readLedger(ledgerFile(repo)).taskType, "code_mend");
});

test("a suite Mend still to do that names an earlier HEAD is written for the HEAD the suite fails at now, never a second Mend", () => {
  const { repo } = idlePublishRun();
  const earlier = headOf(repo.dir);
  addTask(repo, `- [ ] **Mend 1 in Export: the full suite fails at HEAD ${earlier.slice(0, 7)}**\n\n  **Goal:** Make the full suite pass at HEAD again.`);
  writeFileSync(join(repo.dir, "later.txt"), "later\n");
  git(repo, "add", "later.txt");
  git(repo, "commit", "-q", "-m", "a later commit");
  const now = headOf(repo.dir);
  changeUnit(repo, { rebaseSuite: failedAt(now) });

  assertTaskNext(repo, new RegExp(`^Mend 1 in Export: the full suite fails at HEAD ${now.slice(0, 7)}$`));

  const plan = readFileSync(planFile(repo), "utf8");
  assert.ok(!plan.includes(earlier.slice(0, 7)) && !plan.includes("Mend 2"), plan);
  assert.match(plan, /tests\/x\.mjs::breaks/, "the task names what fails now");
});

test("a full suite still red after its Mend tasks stalled gets no further Mend: the unit is set aside for the human", async () => {
  const { STALL_AFTER: SUITE_MENDS } = await import("../../shared-node/limits.mjs");
  const { repo } = idlePublishRun();
  for (let k = 1; k <= SUITE_MENDS; k += 1) addTask(repo, `- [x] **Mend ${k} in Export: the full suite fails at HEAD ${String(k).repeat(7)}**`);
  changeUnit(repo, { rebaseSuite: failedAt(headOf(repo.dir)) });

  const action = statusAction(repo);
  assert.doesNotMatch(action, /plan next/, action);
  assert.match(action, /unit park/, action);
  pb(repo, "plan", "next", PLAN_PATH);

  assert.ok(!readFileSync(planFile(repo), "utf8").includes(`Mend ${SUITE_MENDS + 1} in`), "no Mend past the cap is added");
  const parked = pb(repo, "unit", "park");
  assert.equal(parked.code, 0, parked.stderr);
  assert.equal(JSON.parse(parked.stdout).kind, "decision");
});

// A runner that hung on broken code after a base merge ran 23 minutes (2026-12-16): a suite stopped at its limit is a red
// suite like any, and the task that mends it names the runner, its limit, and the way to raise it if it only needs longer.
test("a full suite stopped at its runner's limit is routed like any red suite: a task names the runner and its limit", () => {
  const { repo } = idlePublishRun();
  changeUnit(repo, { rebaseSuite: failedAt(headOf(repo.dir), { timedOut: true }) });
  const action = statusAction(repo);
  assert.match(action, /plan next/, action);
  assert.doesNotMatch(action, PUBLISH_NAMED, action);
  assertTaskNext(repo, /^Mend 1 in Export: the full suite fails at HEAD [0-9a-f]{7}/);
  const plan = readFileSync(planFile(repo), "utf8");
  assert.match(plan, /runner fake timed out: pb stopped it at its 900s limit \(timeout_seconds\)/, plan);
  assert.match(plan, /config propose test-config\.json runners\.fake\.timeout_seconds/, plan);
});

// ---------- the base moved ----------

test("a base that moved on the remote over the unit's own file: status names pb unit status before anything else", () => {
  const { repo } = idlePublishRun();
  pushFromSecondClone(repo, "export-1.txt", "the base's export\n");
  git(repo, "fetch", "-q", "origin");
  const action = statusAction(repo);
  assert.match(action, /unit status/, action);
  assert.doesNotMatch(action, PUBLISH_NAMED, action);
});

// Live, 2026-12-17: PR 159 went from Mend 2 to Mend 5, each publish merging a base other PRs move several times an hour.
test("a base that moved elsewhere and merges cleanly is left out: status does not send the unit back to take it in", () => {
  const { repo } = idlePublishRun();
  pushFromSecondClone(repo, "other.txt");
  git(repo, "fetch", "-q", "origin");
  assert.doesNotMatch(statusAction(repo), /unit status/);
});

test("a base merged in by hand: status names pb unit status, which records the merge and runs the suite", () => {
  const { repo } = idlePublishRun();
  pushFromSecondClone(repo, "other.txt");
  git(repo, "fetch", "-q", "origin");
  git(repo, "merge", "--no-ff", "-q", "-m", "merge origin/main", "origin/main");
  const action = statusAction(repo);
  assert.match(action, /unit status/, action);
  assert.doesNotMatch(action, PUBLISH_NAMED, action);
});

// ---------- a stale approval ----------

test("an approval the unit's change has moved past is asked again: status names gate eval, which asks the human, and its doubts come back", () => {
  const { repo } = idlePublishRun();
  const doubt = { step: "the session", ambiguity: "Is the CSV header right?", task: "Task A" };
  const path = ledgerFile(repo);
  const ledger = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(ledger.gates[GATE].source, "human");
  writeFileSync(join(repo.dir, "later.txt"), "a later change\n");
  git(repo, "add", "later.txt");
  git(repo, "commit", "-q", "-m", "a later commit");
  changeUnit(repo, { tasks: readUnitRecord(repo).tasks.map((task) => ({ ...task, fullSuite: { passed: true, head: headOf(repo.dir) } })) });
  // The approval carried the doubt the human saw: once it no longer stands, the doubt is open again.
  updateLedger(path, (current) => ({ ...current, gates: { ...current.gates, [GATE]: { ...current.gates[GATE], doubts: [doubt] } } }));
  const action = statusAction(repo);
  assert.match(action, /gate eval/, action);
  assert.doesNotMatch(action, PUBLISH_NAMED, action);
  const evaluated = json(pb(repo, "gate", "eval"));
  assert.equal(evaluated.result, "needs-human");
  assert.ok((readUnitRecord(repo).questions ?? []).some((q) => q.ambiguity === doubt.ambiguity), "the doubt the stale approval carried is open again");
});

// ---------- the run in place ----------

test("a publish run whose unit needs nothing more still names pb publish", () => {
  const { repo } = idlePublishRun();
  assert.match(statusAction(repo), PUBLISH_NAMED);
  assert.ok(existsSync(taskDirOf(repo)));
});

// ---------- conflicts a base merge left marked ----------

// A unit whose last commit is a merge that left same.txt marked, recorded as pb records it.
function markedUnit() {
  const unit = idlePublishRun();
  const { repo } = unit;
  writeFileSync(join(repo.dir, "same.txt"), "<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> origin/main\n");
  git(repo, "add", "same.txt");
  git(repo, "commit", "-q", "-m", "merge with conflicts marked");
  changeUnit(repo, { mergeConflicts: [{ sha: headOf(repo.dir), target: "origin/main", files: ["same.txt"] }] });
  return unit;
}

test("conflicts left marked: status names plan next, publish refuses, and plan next adds the task that resolves them", () => {
  const { repo } = markedUnit();
  assert.match(statusAction(repo), /left conflicts marked in same\.txt[\s\S]*plan next/);
  const refused = pb(repo, "publish");
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /conflict markers are left in same\.txt/);
  assertTaskNext(repo, /^Mend 1 in Export: resolve the conflicts the merge of origin\/main left at [0-9a-f]{7}$/);
});

// A newer conflict merge recorded on top of the one the plan's Mend names (rules: fresh-mend.test.mjs).
function newerMerge(repo) {
  writeFileSync(join(repo.dir, "same.txt"), "<<<<<<< HEAD\nours again\n=======\ntheirs again\n>>>>>>> origin/main\n");
  git(repo, "commit", "-q", "-am", "merge again with conflicts marked");
  const sha = headOf(repo.dir);
  changeUnit(repo, { mergeConflicts: [...readUnitRecord(repo).mergeConflicts, { sha, target: "origin/main", files: ["same.txt"] }] });
  return `Mend 1 in Export: resolve the conflicts the merge of origin/main left at ${sha.slice(0, 7)}`;
}
const mendTitle = (repo) => {
  const ledger = JSON.parse(readFileSync(ledgerFile(repo), "utf8"));
  return { task: ledger.task.split("\n\n")[0], plan: ledger.plan.title, taskJson: JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "task.json"), "utf8")).description };
};

test("a Mend the plan wrote for an earlier merge opens its run naming the merge whose conflicts are open now", () => {
  const { repo } = markedUnit();
  const stale = json(pb(repo, "plan", "next", PLAN_PATH)).next.title;
  const fresh = newerMerge(repo);

  json(pb(repo, "run", "open", "--kind", "code", "--plan", PLAN_PATH));

  assert.deepEqual(mendTitle(repo), { task: fresh, plan: fresh, taskJson: fresh });
  const plan = readFileSync(planFile(repo), "utf8");
  assert.ok(plan.includes(`- [ ] **${fresh}**`) && !plan.includes(stale), plan);
});

test("a newer conflict merge under an open Mend run renames its task to that merge at pb unit status", () => {
  const { repo } = markedUnit();
  json(pb(repo, "plan", "next", PLAN_PATH));
  json(pb(repo, "run", "open", "--kind", "code", "--plan", PLAN_PATH));
  const fresh = newerMerge(repo);

  pb(repo, "unit", "status");

  assert.deepEqual(mendTitle(repo), { task: fresh, plan: fresh, taskJson: fresh });
  assert.ok(readFileSync(planFile(repo), "utf8").includes(`- [ ] **${fresh}**`));
});

test("conflicts still marked after the tasks that tried them stalled are the human's to decide, and no further task is added", () => {
  const { repo } = markedUnit();
  const sha = readUnitRecord(repo).mergeConflicts[0].sha.slice(0, 7);
  addTask(repo, `- [x] **Mend 1 in Export: resolve the conflicts the merge of origin/main left at ${sha}**\n\n- [x] **Mend 2 in Export: resolve the conflicts the merge of origin/main left at ${sha}**\n\n- [x] **Mend 3 in Export: resolve the conflicts the merge of origin/main left at ${sha}**`);
  const before = readFileSync(planFile(repo), "utf8");
  assert.match(statusAction(repo), /after the tasks that tried to resolve them made no progress[\s\S]*the human decides/);
  pb(repo, "plan", "next", PLAN_PATH);
  assert.equal(readFileSync(planFile(repo), "utf8"), before, "no further task");
});

// Live, 2026-12-26 (T9b): Mend 3 stayed in the plan and ran on markers Mend 4 had already resolved.
test("a Mend still to do whose markers are gone leaves the plan at plan next", () => {
  const { repo } = markedUnit();
  const mend = json(pb(repo, "plan", "next", PLAN_PATH)).next.title;
  writeFileSync(join(repo.dir, "same.txt"), "ours\ntheirs\n");
  git(repo, "commit", "-q", "-am", "resolve");

  pb(repo, "plan", "next", PLAN_PATH);

  assert.ok(!readFileSync(planFile(repo), "utf8").includes(mend), "the Mend is retired");
});

// Live, 2026-12-26 (T9b): plan next named a Mend for the older merge with the one file of its record, while the newer merge
// had marked that file again and five more.
test("a file a newer merge marked again is that merge's Mend, which lists every file marked now", () => {
  const { repo } = markedUnit();
  const older = readUnitRecord(repo).mergeConflicts[0];
  const done = `Mend 1 in Export: resolve the conflicts the merge of origin/main left at ${older.sha.slice(0, 7)}`;
  addTask(repo, `- [x] **${done}**`);
  const record = readUnitRecord(repo);
  changeUnit(repo, { tasks: [...record.tasks, { ...record.tasks.at(-1), title: done }] });
  writeFileSync(join(repo.dir, "same.txt"), "<<<<<<< HEAD\nours again\n=======\ntheirs again\n>>>>>>> feat/a\n");
  writeFileSync(join(repo.dir, "other.txt"), "<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> feat/a\n");
  git(repo, "add", "same.txt", "other.txt");
  git(repo, "commit", "-q", "-m", "restack with conflicts marked");
  const newer = headOf(repo.dir);
  changeUnit(repo, { mergeConflicts: [older, { sha: newer, target: "feat/a", files: ["other.txt"] }] });

  const next = json(pb(repo, "plan", "next", PLAN_PATH)).next;

  assert.equal(next.title, `Mend 2 in Export: resolve the conflicts the merge of feat/a left at ${newer.slice(0, 7)}`);
  assert.match(readFileSync(planFile(repo), "utf8"), /\*\*Files with conflict markers:\*\* other\.txt, same\.txt\./);
});

test("resolved conflicts need nothing more: no task, and status goes back to the unit end", () => {
  const { repo } = markedUnit();
  writeFileSync(join(repo.dir, "same.txt"), "ours\ntheirs\n");
  git(repo, "commit", "-q", "-am", "resolve");
  assert.doesNotMatch(withoutPaths(statusAction(repo)), /conflicts/);
});

// A file git left with no marker cannot show its resolution in the tree: the human declares it with the verb that records a
// task they did themselves, as the Mend's own end does (conflictsLeft, Progress rule 1).
test("an unmarked conflict holds until the human records its Mend as done by hand", () => {
  const { repo } = markedUnit();
  changeUnit(repo, { mergeConflicts: [{ ...readUnitRecord(repo).mergeConflicts[0], files: ["same.txt", "orders.txt"] }] });
  writeFileSync(join(repo.dir, "same.txt"), "ours\ntheirs\n");
  git(repo, "commit", "-q", "-am", "resolve the widget");
  const mend = json(pb(repo, "plan", "next", PLAN_PATH)).next.title;
  assert.match(statusAction(repo), /orders\.txt/);

  json(pb(repo, "human", "task", "done", mend, "--plan", PLAN_PATH));

  assert.doesNotMatch(withoutPaths(statusAction(repo)), /conflicts/);
});

test("conflicts still marked come before a base that moved again: status names the task that mends them, not a take-in", () => {
  const { repo } = markedUnit();
  pushFromSecondClone(repo, "other.txt");
  git(repo, "fetch", "-q", "origin");
  const action = statusAction(repo);
  assert.match(action, /left conflicts marked in same\.txt[\s\S]*plan next/, action);
  assert.doesNotMatch(action, /unit status/, action);
});

// ---------- files resolved by hand in a base merge, which pb never reviewed ----------

const REVIEW_TITLE = /^Mend 1 in Export: review the files resolved by hand in the merge at [0-9a-f]{7}$/;
function handResolvedUnit(options) {
  const unit = idlePublishRun({ approve: false, ...options });
  changeUnit(unit.repo, { baseMerges: [{ sha: headOf(unit.repo.dir), resolved: ["a.txt"] }] });
  return unit;
}

test("under auto, files resolved by hand: status names plan next for their review, never a wait, and plan next adds it on the code mend route", () => {
  const { repo } = handResolvedUnit({ mode: "auto" });
  const action = statusAction(repo);
  assert.match(action, /resolved by hand in a\.txt[\s\S]*plan next/, action);
  assert.doesNotMatch(action, /pb-questions|gate eval/, action);
  assertTaskNext(repo, REVIEW_TITLE);
  assert.equal(readLedger(ledgerFile(repo)).taskType, "code_mend", "the review runs the code mend route: no intake, no G:type");
});

test("under auto, a G:publish question already asked about files resolved by hand gives way to their review", () => {
  const { repo } = handResolvedUnit({ mode: "auto" });
  updateLedger(ledgerFile(repo), (ledger) => ({ ...ledger, needsHuman: { gate: GATE, reason: "files resolved by hand in a merge of the base, which pb never reviewed: a.txt", seq: ledger.seq + 1 } }));
  assert.match(statusAction(repo), /resolved by hand in a\.txt[\s\S]*plan next/);
});

test("with a human, files resolved by hand go to G:publish, whose question offers their review", () => {
  const { repo } = handResolvedUnit();
  assert.match(statusAction(repo), /gate eval/);
  const asked = json(pb(repo, "gate", "eval"));
  assert.ok(asked.question.options.some(({ label }) => label === "review first"), JSON.stringify(asked.question.options));
});

test("the human's pick of the review at G:publish: status names plan next, which adds it", () => {
  const { repo } = handResolvedUnit();
  updateLedger(ledgerFile(repo), (ledger) => ({ ...ledger, mergeReview: { asked: "human", at: "2026-12-25T10:00:00.000Z" } }));
  assert.match(statusAction(repo), /resolved by hand in a\.txt[\s\S]*plan next/);
  assertTaskNext(repo, REVIEW_TITLE);
});

test("once reviewed, the files resolved by hand hold nothing: no second review", () => {
  const { repo } = handResolvedUnit({ mode: "auto" });
  changeUnit(repo, { baseMerges: [{ sha: headOf(repo.dir), resolved: ["a.txt"], reviewed: { head: headOf(repo.dir) } }] });
  assert.doesNotMatch(statusAction(repo), /resolved by hand/);
});
