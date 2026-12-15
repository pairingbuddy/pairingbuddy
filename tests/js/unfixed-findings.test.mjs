// Scenario: unfixed-findings. A task is never done while a real problem its review found has no fix that stuck: G:task-end
// asks the human under any policy, and a task already ended that way has its problems carried into the unit's questions.
// Live case (2026-12-08): the safety net of Task 115d2 found five real problems, its only fix was rolled back at the cap,
// and G:task-end passed under auto, so the task was ticked done with every problem left in the code.
import "./isolated-tmpdir.mjs";
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { sha256 } from "./tap-fixture.mjs";
import { pbJson } from "./pb-json.mjs";
import { recordGreenFullSuite } from "./ledger-fixture.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const TASK_END = "G:task-end";
const SAFETY_NET = "code-safety-net";
const CONFIG_TEXT = '{"runners":{}}\n';
const BRANCH = "feat/x";
const BASE_SHA = "b".repeat(40);
const TASK = "Task 7: Totals count quantity";

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function makeLedger(over = {}) {
  return {
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType: "bug_fix",
    owner: { sessionId: null, lastSeen: null }, task: TASK,
    plan: { path: "", title: "" }, configHash: sha256(CONFIG_TEXT),
    policy: { mode: "auto", source: "permission_mode" },
    stage: { name: SAFETY_NET, status: "done", runId: "wf_1", attempt: 1, startedAt: null },
    stages: [{ name: "code-scenarios", status: "done", attempt: 1 }, { name: "code-tdd", status: "done", attempt: 1 }, { name: SAFETY_NET, status: "done", attempt: 1 }],
    gates: { "G:scenarios": { source: "auto" } }, tests: {}, commits: [], retries: {}, spend: { agents: 0, tokens: 0 },
    stop: null, needsHuman: null,
    ...over,
  };
}

// A repo whose run finished its safety net, so G:task-end is due.
function makeRepo(ledger = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "unfixed-findings-")));
  tempDirs.push(dir);
  execFileSync("git", ["init", "-q"], { cwd: dir });
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), CONFIG_TEXT);
  const ledgerPath = join(taskDir, "ledger.json");
  writeLedger(ledgerPath, makeLedger(ledger));
  return { dir, taskDir, ledgerPath, ledger: () => readLedger(ledgerPath) };
}

function runPb(repo, args) {
  const { PAIRINGBUDDY_GATE_POLICY: _inherited, ...env } = process.env;
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], { cwd: repo.dir, env: { ...env, CLAUDE_PLUGIN_ROOT: ROOT, PAIRINGBUDDY_SOLO: "", CLAUDE_CODE_ENTRYPOINT: "" }, encoding: "utf8" });
  return { code: status, stdout, stderr };
}

function gateEval(repo) {
  const result = runPb(repo, ["gate", "eval"]);
  assert.equal(result.code, 0, `pb gate eval exits 0: ${result.stdout} ${result.stderr}`);
  return pbJson(result.stdout);
}

const netKey = (role, item, round = 1) => `${SAFETY_NET}.${role}.${item}.r${round}.a1`;
const writeNet = (artifacts, key, body) => writeFileSync(join(artifacts, `${key}.json`), JSON.stringify({ pb_key: key, ambiguity: "", ...body }));
const REAL = { rule: "R", severity: "high", kind: "fix-here", title: "order_total ignores quantity", claim: "order_total sums prices and never multiplies by quantity.", where: "cart.py:3" };

// The safety-net round: the code lens found REAL, its refuter gave `refuterVerdict`, and when `check` is given a fix ran
// in round 2 and the course checker said `check`. `rolledBack` puts that fix on the ledger's rollbacks.
function reviewed(artifacts, { refuterVerdict = "survives", check, finding = REAL } = {}) {
  writeNet(artifacts, netKey("lens", "code"), { findings: [finding] });
  for (const lens of ["tests", "existing-behaviour", "corpus-misalignment", "family"]) writeNet(artifacts, netKey("lens", lens), { findings: [] });
  writeNet(artifacts, netKey("refuter", "code-1"), { finding_id: "code-1", verdict: refuterVerdict, reason: "checked" });
  if (check !== undefined) {
    writeNet(artifacts, netKey("fix", "g1", 2), { commit_subject: "fix: totals", files_changed: ["cart.py"], approach: "multiply" });
    writeNet(artifacts, netKey("course-checker", "g1", 2), { finding_id: "code-1", verdict: check, mistake: check === "better" ? "none" : "missed-finding", what_went_wrong: check === "better" ? "" : "quantity still ignored" });
  }
}

const rolledBackFix = { fixes: { rollbacks: [{ key: netKey("fix", "g1", 2), kind: "commit", ref: "refs/x", sha: "c".repeat(40), base: "d".repeat(40) }], capped: [{ stage: SAFETY_NET, attempt: 1, reason: "capped" }] } };

describe("G:task-end with real problems the review could not fix", () => {
  test("asks under auto when a real finding was left as is, and names it", () => {
    const repo = makeRepo();
    reviewed(join(repo.taskDir, "artifacts"));

    const asked = gateEval(repo);

    assert.equal(asked.result, "needs-human", `the gate asks: ${JSON.stringify(asked)}`);
    assert.equal(asked.gate, TASK_END);
    assert.match(asked.reason, /^the review left 1 real problem unfixed: order_total ignores quantity \(cart\.py:3\)/);
    assert.equal(repo.ledger().gates[TASK_END], undefined, "nothing is recorded: the human decides");
  });

  test("asks when the only fix was rolled back, as at the cap (the live case)", () => {
    const repo = makeRepo(rolledBackFix);
    reviewed(join(repo.taskDir, "artifacts"), { check: "better" });

    const asked = gateEval(repo);

    assert.equal(asked.result, "needs-human");
    assert.match(asked.reason, /real problem unfixed/);
  });

  test("asks when the course checker did not keep the fix", () => {
    const repo = makeRepo();
    reviewed(join(repo.taskDir, "artifacts"), { check: "wrong-direction" });

    assert.match(gateEval(repo).reason, /real problem unfixed/);
  });

  test("the question shows each unfixed problem and what approve and redo mean", () => {
    const repo = makeRepo();
    reviewed(join(repo.taskDir, "artifacts"));

    const asked = gateEval(repo);
    const text = JSON.stringify(asked);

    assert.match(text, /order_total ignores quantity/);
    assert.match(text, /Not fixed:/);
    assert.match(text, /redo/i);
  });

  test("a kept fix answers the finding: G:task-end passes under auto", () => {
    const repo = makeRepo();
    reviewed(join(repo.taskDir, "artifacts"), { check: "better" });

    assert.equal(gateEval(repo).result, "auto-pass");
  });

  test("a refuted finding is no real problem: G:task-end passes under auto", () => {
    const repo = makeRepo();
    reviewed(join(repo.taskDir, "artifacts"), { refuterVerdict: "refuted" });

    assert.equal(gateEval(repo).result, "auto-pass");
  });

  test("a finding with no rule (not blocking) left as is does not ask", () => {
    const repo = makeRepo();
    const { rule: _rule, ...noRule } = REAL;
    reviewed(join(repo.taskDir, "artifacts"), { finding: { ...noRule, severity: "medium" } });

    assert.equal(gateEval(repo).result, "auto-pass");
  });
});

describe("pb task end with an auto pass on real problems left unfixed", () => {
  const atTaskEnd = (taskEnd) => ({
    gates: { "G:type": { source: "auto" }, "G:scenarios": { source: "auto" }, [TASK_END]: taskEnd },
    stages: [{ name: "intake", status: "done", attempt: 1 }, ...makeLedger().stages],
  });
  // An older pb passed G:task-end under auto on them, or the record was made before the review ran again.
  test("refuses, withdraws the auto pass, and names the problems, so pb gate eval asks the human", () => {
    const repo = makeRepo(atTaskEnd({ source: "auto" }));
    reviewed(join(repo.taskDir, "artifacts"));
    recordGreenFullSuite(repo.dir, repo.ledgerPath);

    const ended = runPb(repo, ["task", "end"]);

    assert.notEqual(ended.code, 0, `pb task end refuses: ${ended.stdout}`);
    assert.match(ended.stderr, /real problem unfixed: order_total ignores quantity \(cart\.py:3\)/);
    assert.match(ended.stderr, /pb\.mjs gate eval/);
    assert.equal(repo.ledger().gates[TASK_END], undefined, "the auto pass is withdrawn");
    assert.equal(gateEval(repo).result, "needs-human");
  });

  test("a human's approval stands: the human accepted the problems as they are", () => {
    const repo = makeRepo(atTaskEnd({ source: "human", answer: "approve" }));
    reviewed(join(repo.taskDir, "artifacts"));
    recordGreenFullSuite(repo.dir, repo.ledgerPath);

    const ended = runPb(repo, ["task", "end"]);

    assert.equal(ended.code, 0, `the task ends: ${ended.stderr}`);
    assert.doesNotMatch(ended.stderr, /real problem unfixed/);
  });
});

// ---------- the family: every review with a fix loop, not only the safety net ----------

const scenariosKey = (role, item) => `code-scenarios.${role}.${item}.r1.a1`;
function scenariosReviewed(artifacts, finding = { ...REAL, title: "A case only a live run can pass", where: "scenarios s2" }) {
  writeNet(artifacts, scenariosKey("lens", "necessity"), { findings: [finding] });
  for (const lens of ["pyramid-level", "patterns", "anti-patterns"]) writeNet(artifacts, scenariosKey("lens", lens), { findings: [] });
  writeNet(artifacts, scenariosKey("refuter", "necessity-1"), { finding_id: "necessity-1", verdict: "survives", reason: "checked" });
}

describe("G:task-end weighs every review of the run that has a fix loop", () => {
  test("a scenarios review an auto pass let through, its real finding left as is, asks at G:task-end", () => {
    const repo = makeRepo();
    reviewed(join(repo.taskDir, "artifacts"), { check: "better" });
    scenariosReviewed(join(repo.taskDir, "artifacts"));

    const asked = gateEval(repo);

    assert.equal(asked.result, "needs-human", JSON.stringify(asked));
    assert.match(asked.reason, /A case only a live run can pass \(scenarios s2\)/);
  });

  test("a scenarios review a human approved at G:scenarios is settled: it does not ask again", () => {
    const repo = makeRepo({ gates: { "G:scenarios": { source: "human", answer: "approve" } } });
    reviewed(join(repo.taskDir, "artifacts"), { check: "better" });
    scenariosReviewed(join(repo.taskDir, "artifacts"));

    assert.equal(gateEval(repo).result, "auto-pass");
  });

  test("a spike write-up whose review left a real problem unfixed asks at G:task-end", () => {
    const spike = "code-spike-document";
    const repo = makeRepo({ taskType: "spike", stage: { name: spike, status: "done", runId: "wf_1", attempt: 1, startedAt: null }, stages: [{ name: "code-spike-unit", status: "done", attempt: 1 }, { name: spike, status: "done", attempt: 1 }], gates: { "G:unit": { source: "auto" } } });
    const key = `${spike}.lens.claims-against-recorded-evidence.r1.a1`;
    writeNet(join(repo.taskDir, "artifacts"), key, { findings: [{ ...REAL, title: "Claims a speedup no run shows", where: "docs/spike.md" }] });

    const asked = gateEval(repo);

    assert.equal(asked.result, "needs-human", JSON.stringify(asked));
    assert.match(asked.reason, /Claims a speedup no run shows/);
  });

  test("a review of an earlier stage attempt a re-run replaced does not count", () => {
    const repo = makeRepo({ stages: [{ name: "code-scenarios", status: "done", attempt: 2 }, { name: "code-tdd", status: "done", attempt: 1 }, { name: SAFETY_NET, status: "done", attempt: 1 }] });
    reviewed(join(repo.taskDir, "artifacts"), { check: "better" });
    scenariosReviewed(join(repo.taskDir, "artifacts"));

    assert.equal(gateEval(repo).result, "auto-pass");
  });
});

// ---------- a task already ticked done with real problems left ----------

const KEPT = ["reports", "runs"];

function withUnit(repo, questions = []) {
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "T1", plan: null, tracer: null, branch: BRANCH, base: "main", baseSha: BASE_SHA, configHash: "a".repeat(64), gitConfigHash: "a".repeat(64), tasks: [], commits: [], questions }));
}

const unitOf = (repo) => JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8"));

// A kept run of an ended task: its ledger with G:task-end as `taskEnd` recorded it, its safety-net round, and kept.json.
function keptRun(repo, runId, { taskEnd = { source: "auto" }, unit = `${BRANCH} ${BASE_SHA}`, task = "Task 6: Unit end", check, ledger = {} } = {}) {
  const dir = join(repo.dir, ".pairingbuddy", ...KEPT, runId);
  mkdirSync(join(dir, "artifacts"), { recursive: true });
  writeLedger(join(dir, "ledger.json"), makeLedger({ runId, task, gates: { "G:scenarios": { source: "auto" }, [TASK_END]: taskEnd }, ...ledger }));
  reviewed(join(dir, "artifacts"), { check });
  writeFileSync(join(dir, "kept.json"), JSON.stringify({ unit, endedAt: "2026-12-08T18:06:20.356Z" }));
}

// The current run is a fresh task, still at its scenarios.
const freshRun = () => makeRepo({ task: TASK, stage: { name: "code-scenarios", status: "active", runId: "wf_2", attempt: 1, startedAt: null }, stages: [{ name: "code-scenarios", status: "active", attempt: 1 }], gates: {} });

describe("pb status carries a ticked task's unfixed problems into the unit's questions", () => {
  test("once, as a question for the human, naming the task and each problem", () => {
    const repo = freshRun();
    withUnit(repo);
    keptRun(repo, "run-a");

    assert.equal(runPb(repo, ["status", "--json"]).code, 0);
    assert.equal(runPb(repo, ["status", "--json"]).code, 0);

    const questions = unitOf(repo).questions;
    assert.equal(questions.length, 1, `one question, not one per status: ${JSON.stringify(questions)}`);
    const [question] = questions;
    assert.equal(question.gate, TASK_END);
    assert.equal(question.task, "Task 6: Unit end");
    assert.match(question.ambiguity, /ticked done/);
    assert.match(question.ambiguity, /order_total ignores quantity \(cart\.py:3\)/);
    assert.ok(Array.isArray(question.options) && question.options.some((option) => /rework/i.test(option)), "rework is offered");
  });

  test("the live shape: a fix the checker kept but the cap's rollback undid is carried as unfixed", () => {
    const repo = freshRun();
    withUnit(repo);
    keptRun(repo, "run-a", { check: "better", ledger: rolledBackFix });

    runPb(repo, ["status", "--json"]);

    assert.equal(unitOf(repo).questions.length, 1);
  });

  test("two ended tasks of the unit each carry their own question", () => {
    const repo = freshRun();
    withUnit(repo);
    keptRun(repo, "run-a", { task: "Task 5: Root reports" });
    keptRun(repo, "run-b", { task: "Task 6: Unit end" });

    runPb(repo, ["status", "--json"]);

    assert.deepEqual(unitOf(repo).questions.map(({ task }) => task).sort(), ["Task 5: Root reports", "Task 6: Unit end"]);
  });

  test("pb status --action with no run yet still carries them", () => {
    const repo = freshRun();
    withUnit(repo);
    keptRun(repo, "run-a");
    rmSync(repo.taskDir, { recursive: true, force: true });

    assert.equal(runPb(repo, ["status", "--action"]).code, 0);

    assert.equal(unitOf(repo).questions.length, 1);
  });

  test("the status reports the question it carried", () => {
    const repo = freshRun();
    withUnit(repo);
    keptRun(repo, "run-a");

    const status = pbJson(runPb(repo, ["status", "--json"]).stdout);

    assert.equal(status.questions?.open, 1);
  });

  test("a task whose G:task-end a human approved is not carried: the human accepted it", () => {
    const repo = freshRun();
    withUnit(repo);
    keptRun(repo, "run-a", { taskEnd: { source: "human", answer: "approve" } });

    runPb(repo, ["status", "--json"]);

    assert.deepEqual(unitOf(repo).questions, []);
  });

  test("a task whose fix was kept has nothing to carry", () => {
    const repo = freshRun();
    withUnit(repo);
    keptRun(repo, "run-a", { check: "better" });

    runPb(repo, ["status", "--json"]);

    assert.deepEqual(unitOf(repo).questions, []);
  });

  test("a kept run of another unit is not carried", () => {
    const repo = freshRun();
    withUnit(repo);
    keptRun(repo, "run-a", { unit: `other ${"c".repeat(40)}` });

    runPb(repo, ["status", "--json"]);

    assert.deepEqual(unitOf(repo).questions, []);
  });

  test("an answered carried question is not asked again", () => {
    const repo = freshRun();
    withUnit(repo);
    keptRun(repo, "run-a");
    runPb(repo, ["status", "--json"]);
    const unit = unitOf(repo);
    writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ ...unit, questions: unit.questions.map((q) => ({ ...q, answer: "Leave them", answeredAt: "2026-12-09T10:00:00Z" })) }));

    runPb(repo, ["status", "--json"]);

    assert.equal(unitOf(repo).questions.length, 1);
  });
});

// Live case (2026-12-10, unit T11w): an older pb kept questions past 20 only as a count (questionsMore: 6), their text
// gone from the unit, and /pb-questions could show none of them. The next pb call rebuilds each one from where pb still
// holds its text, and turns each it cannot rebuild into a question that says so, so every question counted can be listed.
describe("a unit left with questions kept only as a count gets them back", () => {
  const withCount = (repo, questionsMore, { questions = [], reviewsCarried } = {}) => {
    withUnit(repo, questions);
    const unit = unitOf(repo);
    writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ ...unit, questionsMore, ...(reviewsCarried ? { reviewsCarried } : {}) }));
  };
  const DEFERRED = { step: "a reviewer", ambiguity: "Should the report keep the tap run?" };
  const scenariosWithFinalChecks = (artifacts) => writeFileSync(join(artifacts, "code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1.json"), JSON.stringify({
    pb_key: "code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1", ambiguity: "",
    scenarios: [{ description: "totals", tests: ["totals-count-quantity"] }],
    final_checks: [{ description: "Run the live smoke against a real session", command: "node smoke.mjs", why: "it costs money" }],
  }));
  const currentRunPassedScenarios = () => {
    const repo = makeRepo({ task: TASK, stage: { name: "code-tdd", status: "active", runId: "wf_2", attempt: 1, startedAt: null }, stages: [{ name: "code-scenarios", status: "done", attempt: 1 }, { name: "code-tdd", status: "active", attempt: 1 }], gates: { "G:scenarios": { source: "auto" } } });
    scenariosWithFinalChecks(join(repo.taskDir, "artifacts"));
    return repo;
  };

  test("rebuilds a gate's deferred doubt, a carried review and the final checks, and keeps no count", () => {
    const repo = currentRunPassedScenarios();
    withCount(repo, 3, { reviewsCarried: ["run-a"] });
    keptRun(repo, "run-a", { taskEnd: { source: "auto", deferred: [DEFERRED] } });

    const status = pbJson(runPb(repo, ["status", "--json"]).stdout);

    const unit = unitOf(repo);
    assert.equal(Object.hasOwn(unit, "questionsMore"), false, "no bare count is left");
    const texts = unit.questions.map(({ ambiguity }) => ambiguity);
    assert.equal(texts.length, 3, JSON.stringify(texts));
    assert.ok(texts.includes(DEFERRED.ambiguity), "the deferred doubt, from the kept run's gate record");
    assert.ok(texts.some((text) => /ticked done/.test(text) && /order_total ignores quantity/.test(text)), "the carried review, from the kept run's review");
    assert.ok(texts.some((text) => /Run the live smoke against a real session/.test(text)), "the final checks, from the run's scenarios");
    assert.deepEqual(status.questionsRecovered, { rebuilt: 3, lost: 0 });
    assert.equal(status.questions?.open, 3, "every question counted is one the unit lists");
  });

  test("a question whose text is nowhere comes back as one that says so, which the human can see and answer", () => {
    const repo = freshRun();
    withCount(repo, 2);

    const status = pbJson(runPb(repo, ["status", "--json"]).stdout);

    const unit = unitOf(repo);
    assert.equal(Object.hasOwn(unit, "questionsMore"), false);
    assert.equal(unit.questions.length, 2);
    for (const question of unit.questions) assert.match(question.ambiguity, /only as a count.*text is lost.*pb question add/s);
    assert.deepEqual(status.questionsRecovered, { rebuilt: 0, lost: 2 });
    const answered = runPb(repo, ["human", "answer", "1", "Added", "again"]);
    assert.equal(answered.code, 0, answered.stderr);
  });

  test("a doubt the unit still holds is not added twice, and only what is still missing is lost", () => {
    const repo = freshRun();
    withCount(repo, 2, { questions: [{ gate: TASK_END, task: "Task 6: Unit end", step: DEFERRED.step, ambiguity: DEFERRED.ambiguity }], reviewsCarried: ["run-a"] });
    keptRun(repo, "run-a", { taskEnd: { source: "auto", deferred: [DEFERRED] }, check: "better" });

    const status = pbJson(runPb(repo, ["status", "--json"]).stdout);

    assert.equal(unitOf(repo).questions.filter(({ ambiguity }) => ambiguity === DEFERRED.ambiguity).length, 1);
    assert.deepEqual(status.questionsRecovered, { rebuilt: 0, lost: 2 });
  });

  test("runs once: the next pb call finds no count and adds nothing", () => {
    const repo = freshRun();
    withCount(repo, 1);
    runPb(repo, ["status", "--json"]);

    const again = pbJson(runPb(repo, ["status", "--json"]).stdout);

    assert.equal(unitOf(repo).questions.length, 1);
    assert.equal(Object.hasOwn(again, "questionsRecovered"), false);
  });

  test("any pb call heals it, not only status", () => {
    const repo = freshRun();
    withCount(repo, 1);

    const added = runPb(repo, ["question", "add", "--new", "--text", "Rework", "the", "bugs?"]);

    assert.equal(added.code, 0, added.stderr);
    const unit = unitOf(repo);
    assert.equal(Object.hasOwn(unit, "questionsMore"), false);
    assert.equal(unit.questions.length, 2);
    assert.equal(pbJson(added.stdout).open, 2);
  });
});
