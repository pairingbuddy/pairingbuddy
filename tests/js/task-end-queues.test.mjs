// Scenario: task-end-queues. Under auto with a unit open, what G:task-end would ask about never stops the run: the task
// ends, the human's decisions wait on the unit's questions, and G:publish is where they are decided (guarantee 4). Live
// case (2026-12-13): Task 116's review left three unfixed findings, all test style or a repeat of a fixed one, and the
// session asked at G:task-end and waited all night.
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
import { violations } from "./schema-check.mjs";
import { recordGreenFullSuite } from "./ledger-fixture.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const TASK_END = "G:task-end";
const SAFETY_NET = "code-safety-net";
const CONFIG_TEXT = '{"runners":{}}\n';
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

// A repo whose run finished its safety net, so G:task-end is due; with a unit open unless unit is null.
function makeRepo({ ledger = {}, unit = { unit: "T1a", tasks: [], commits: [] } } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "task-end-queues-")));
  tempDirs.push(dir);
  execFileSync("git", ["init", "-q"], { cwd: dir });
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), CONFIG_TEXT);
  const ledgerPath = join(taskDir, "ledger.json");
  writeLedger(ledgerPath, makeLedger(ledger));
  const unitPath = join(dir, ".pairingbuddy", "run", "unit.json");
  if (unit !== null) writeFileSync(unitPath, JSON.stringify(unit));
  return { dir, taskDir, ledgerPath, ledger: () => readLedger(ledgerPath), unit: () => JSON.parse(readFileSync(unitPath, "utf8")) };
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
const LENSES = ["code", "tests", "existing-behaviour", "corpus-misalignment", "family"];

const RISK = { rule: "R", severity: "medium", kind: "risk", title: "order_total ignores quantity", claim: "order_total sums prices and never multiplies by quantity.", where: "cart.py:3" };
const STYLE = { rule: "test names state the behaviour", severity: "medium", kind: "fix-here", title: "Usage test depends on CLI usage text", claim: "The test matches the exact usage wording.", where: "tests/js/usage.test.mjs:12" };
const LOSES = { rule: "R", severity: "medium", kind: "risk", title: "branch -D force-deletes on a missing sha", claim: "git branch -D runs when the view has no head sha, which discards unmerged commits.", where: "cli/pb.mjs:3066", loses_work: true };

// One safety-net round: each lens's findings (all survive their refuters). `fixed` names the lens whose finding the
// review's one fix's check named when it kept the fix in round 2: a kept fix answers every finding that stands.
function reviewed(artifacts, findingsByLens, { fixed = [] } = {}) {
  for (const lens of LENSES) writeNet(artifacts, netKey("lens", lens), { findings: findingsByLens[lens] ?? [] });
  for (const lens of LENSES) (findingsByLens[lens] ?? []).forEach((_, i) => writeNet(artifacts, netKey("refuter", `${lens}-${i + 1}`), { finding_id: `${lens}-${i + 1}`, verdict: "survives", reason: "checked" }));
  fixed.forEach((lens) => {
    writeNet(artifacts, netKey("fix", "g1", 2), { commit_subject: "fix", files_changed: ["x"], approach: "fix" });
    writeNet(artifacts, netKey("course-checker", "g1", 2), { finding_id: `${lens}-1`, verdict: "better", mistake: "none", what_went_wrong: "" });
  });
}

describe("under auto with a unit open, G:task-end sets its decisions aside and the run goes on", () => {
  test("a real problem the review left unfixed is queued on the unit's questions, and the gate passes", () => {
    const repo = makeRepo();
    reviewed(join(repo.taskDir, "artifacts"), { code: [RISK] });

    const passed = gateEval(repo);

    assert.equal(passed.result, "auto-pass", `the gate passes: ${JSON.stringify(passed)}`);
    assert.equal(passed.gate, TASK_END);
    const questions = repo.unit().questions;
    assert.equal(questions.length, 1, `one question: ${JSON.stringify(questions)}`);
    assert.match(questions[0].ambiguity, /order_total ignores quantity \(cart\.py:3\)/);
    assert.deepEqual(questions[0].options, ["Rework them in this unit", "Leave them as they are"]);
    assert.equal(questions[0].answer, "Rework them in this unit", "pb decides it with the recommended option, and the end review lists it");
    assert.equal(questions[0].answeredBy, "pb");
    assert.equal(repo.ledger().gates[TASK_END].source, "auto");
  });

  test("a local quality point left unfixed gets its rework round (rework limits), decided by pb", () => {
    const repo = makeRepo();
    reviewed(join(repo.taskDir, "artifacts"), { tests: [STYLE] });

    const passed = gateEval(repo);

    assert.equal(passed.result, "auto-pass");
    const [question] = repo.unit().questions;
    assert.match(question.ambiguity, /Usage test depends on CLI usage text/);
    assert.deepEqual([question.answer, question.answeredBy], ["Rework them in this unit", "pb"]);
    assert.deepEqual(repo.unit().acceptedFindings ?? [], []);
  });

  test("a finding that repeats one a kept fix answered is that one finding, fixed: nothing is left at the gate", () => {
    const repo = makeRepo();
    const fixedOne = { ...RISK, title: "Stale placeholder comment in test file", where: "tests/js/a.test.mjs:5", kind: "fix-here" };
    const repeat = { ...RISK, title: "Stale placeholder comment in new test file", where: "tests/js/a.test.mjs:5" };
    reviewed(join(repo.taskDir, "artifacts"), { code: [fixedOne], tests: [repeat] }, { fixed: ["code"] });

    assert.equal(gateEval(repo).result, "auto-pass");
    assert.deepEqual(repo.unit().questions ?? [], []);
    assert.deepEqual(repo.unit().acceptedFindings ?? [], [], "the repeat is not a second finding to accept");
  });

  test("a finding another lens said at other lines is answered by the review's one kept fix too: nothing is left at the gate", () => {
    const repo = makeRepo();
    const fixedOne = { ...RISK, title: "Stale placeholder comment in test file", where: "tests/js/a.test.mjs:5", kind: "fix-here" };
    const repeat = { ...RISK, title: "Stale placeholder comment in new test file", where: "tests/js/a.test.mjs:9" };
    reviewed(join(repo.taskDir, "artifacts"), { code: [fixedOne], tests: [repeat] }, { fixed: ["code"] });

    assert.equal(gateEval(repo).result, "auto-pass");
    assert.deepEqual(repo.unit().questions ?? [], []);
    assert.deepEqual(repo.unit().acceptedFindings ?? [], []);
  });

  test("three local quality points go to one rework round together: one question, never three", () => {
    const repo = makeRepo();
    const placeholder = { ...STYLE, title: "Stale placeholder comment in new test file", where: "tests/js/b.test.mjs:5" };
    const regexes = { ...STYLE, title: "Plan-skill tests are brittle multi-line regexes", where: "tests/js/b.test.mjs:271-336" };
    reviewed(join(repo.taskDir, "artifacts"), { tests: [placeholder, regexes, STYLE] });

    assert.equal(gateEval(repo).result, "auto-pass");
    assert.deepEqual(repo.unit().questions.map(({ findings }) => findings.length), [3]);
  });

  test("a finding that can lose work is queued and set to be reworked at once, by pb", () => {
    const repo = makeRepo();
    reviewed(join(repo.taskDir, "artifacts"), { code: [LOSES] });

    assert.equal(gateEval(repo).result, "auto-pass");
    const [question] = repo.unit().questions;
    assert.match(question.ambiguity, /branch -D force-deletes on a missing sha/);
    assert.equal(question.answer, "Rework them in this unit");
    assert.equal(question.answeredBy, "pb");
  });

  test("a loss-of-work finding left again is decided by pb again, bounded by the rework limits", () => {
    const repo = makeRepo({ unit: { unit: "T1a", tasks: [], commits: [] } });
    reviewed(join(repo.taskDir, "artifacts"), { code: [LOSES] });

    assert.equal(gateEval(repo).result, "auto-pass");
    const [question] = repo.unit().questions;
    assert.equal(question.answer, "Rework them in this unit", "nobody is asked mid-run");
    assert.equal(question.answeredBy, "pb");
  });

  test("a failed final check is queued, and the gate passes", () => {
    const repo = makeRepo({ ledger: { finalChecks: [{ id: "live-smoke", result: "fail", note: "the smoke run timed out", at: "2026-12-13T08:00:00.000Z" }] } });
    reviewed(join(repo.taskDir, "artifacts"), {});

    assert.equal(gateEval(repo).result, "auto-pass");
    const [question] = repo.unit().questions;
    assert.match(question.ambiguity, /live-smoke/);
    assert.match(question.ambiguity, /timed out/);
  });

  // A review that could not see its subject is work left, never a pass: it gets a rework round like a real problem.
  test("a review whose lens could not see its subject is queued to be reworked, never passed as reviewed", () => {
    const repo = makeRepo();
    const artifacts = join(repo.taskDir, "artifacts");
    reviewed(artifacts, {});
    writeNet(artifacts, netKey("lens", "code"), { findings: [], could_not_review: true, not_checked: "I could not run git" });

    assert.equal(gateEval(repo).result, "auto-pass");
    const [question] = repo.unit().questions;
    assert.match(question.ambiguity, /could not see what it was asked to review/);
    assert.equal(question.answer, "Rework them in this unit");
  });

  test("a refactoring step left undone is queued, and the gate passes", () => {
    const repo = makeRepo({ ledger: { checkpoints: [{ step: "refactor-step", stage: "code-refactor-apply", key: "code-refactor-apply.step.extract-total.r1.a1", attempt: 1, leftAsIs: "refused 3 times" }] } });
    reviewed(join(repo.taskDir, "artifacts"), {});

    assert.equal(gateEval(repo).result, "auto-pass");
    assert.match(repo.unit().questions[0].ambiguity, /extract-total/);
  });

  // The rework a left step becomes is a new task in a new run, where "step2" means nothing: the question names the work.
  test("a refactoring step left undone is queued with what it was to do and what blocked it", () => {
    const scopeKey = "code-refactor-scope.scope-refactoring.-.r1.a1";
    const left = { declined: true, blocker: "Should the step rename the test?" };
    const repo = makeRepo({ ledger: { checkpoints: [{ step: "refactor-step", stage: "code-refactor-apply", key: "code-refactor-apply.refactor-tests.step1.r1.a1", attempt: 1, leftAsIs: left }] } });
    const artifacts = join(repo.taskDir, "artifacts");
    writeFileSync(join(artifacts, `${scopeKey}.json`), JSON.stringify({ pb_key: scopeKey, ambiguity: "", code_issues: [], test_issues: [{ file: "tests/a.test.ts", line: 3, issue_type: "misleading_test_name", description: "The name says a totals round up, but the test checks they round half to even", suggestion: "Rename it to say what it checks" }] }));
    reviewed(artifacts, {});

    assert.equal(gateEval(repo).result, "auto-pass");
    const [question] = repo.unit().questions;
    assert.match(question.ambiguity, /totals round up, but the test checks they round half to even/);
    assert.match(question.ambiguity, /Should the step rename the test\?/);
  });

  test("a real problem and a reviewer's doubt are both queued in one pass", () => {
    const repo = makeRepo();
    const artifacts = join(repo.taskDir, "artifacts");
    reviewed(artifacts, { code: [RISK] });
    writeNet(artifacts, netKey("lens", "tests"), { findings: [], ambiguity: "Should totals round half up?" });

    assert.equal(gateEval(repo).result, "auto-pass");
    const texts = repo.unit().questions.map(({ ambiguity }) => ambiguity).join(" | ");
    assert.match(texts, /round half up/);
    assert.match(texts, /order_total ignores quantity/);
  });

  test("pb task end then ends the task, and pb status does not queue the same problems again", () => {
    const repo = makeRepo({ ledger: { gates: { "G:type": { source: "auto" }, "G:scenarios": { source: "auto" } }, stages: [{ name: "intake", status: "done", attempt: 1 }, ...makeLedger().stages] } });
    reviewed(join(repo.taskDir, "artifacts"), { code: [RISK] });
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "base"], { cwd: repo.dir });
    assert.equal(gateEval(repo).result, "auto-pass");
    recordGreenFullSuite(repo.dir, repo.ledgerPath);

    const ended = runPb(repo, ["task", "end"]);
    assert.equal(ended.code, 0, `the task ends: ${ended.stdout} ${ended.stderr}`);
    runPb(repo, ["status"]);

    assert.equal(repo.unit().questions.length, 1, `queued once: ${JSON.stringify(repo.unit().questions)}`);
  });
});

describe("what still stops at G:task-end", () => {
  test("with no unit open there is no queue, so the human is asked", () => {
    const repo = makeRepo({ unit: null });
    reviewed(join(repo.taskDir, "artifacts"), { code: [RISK] });

    assert.equal(gateEval(repo).result, "needs-human");
  });

  test("outside auto the human is asked, about the real problem only", () => {
    const repo = makeRepo({ ledger: { policy: { mode: "default", source: "permission_mode" } } });
    reviewed(join(repo.taskDir, "artifacts"), { code: [RISK], tests: [STYLE] });

    const asked = gateEval(repo);
    assert.equal(asked.result, "needs-human");
    assert.match(asked.reason, /order_total ignores quantity/);
    assert.doesNotMatch(asked.reason, /Usage test depends/);
    assert.match(asked.question.question, /Accepted without asking: Usage test depends on CLI usage text/, "the question still shows the accepted one");
    assert.doesNotMatch(asked.question.question, /- Usage test depends/, "it is not listed as not fixed");
  });
});

describe("the unit record keeps what was set aside in its schema", () => {
  test("a pb-answered question, the accepted findings and the reworked-once list validate, past 20 questions too", () => {
    const many = Array.from({ length: 21 }, (_, i) => ({ gate: "G:task-end", task: TASK, step: "a reviewer", ambiguity: `Question ${i + 1}?` }));
    const repo = makeRepo({ unit: { unit: "T1a", plan: "docs/plans/p.md", tracer: "T1a", gitConfigHash: "d".repeat(64), branch: "feat/x", base: "main", baseSha: "b".repeat(40), configHash: "c".repeat(64), tasks: [], commits: [], questions: many } });
    reviewed(join(repo.taskDir, "artifacts"), { code: [LOSES], tests: [STYLE] });
    assert.equal(gateEval(repo).result, "auto-pass");

    const schema = JSON.parse(readFileSync(new URL("../../contracts/schemas/unit.schema.json", import.meta.url), "utf8"));
    assert.deepEqual(violations(schema, repo.unit()), [], "the record validates against the unit schema");
  });
});

describe("the review of the files resolved by hand in a base merge", () => {
  test("its task's end records the merge reviewed at the task's head, so G:publish under auto no longer waits on it", async () => {
    const { handResolved } = await import("../../shared-node/publish.mjs");
    const repo = makeRepo();
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "merge"], { cwd: repo.dir });
    const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo.dir, encoding: "utf8" }).trim();
    const title = `Mend 1 in T1a: review the files resolved by hand in the merge at ${head.slice(0, 7)}`;
    writeLedger(repo.ledgerPath, makeLedger({ seq: 1, task: title, taskType: "code_mend", stages: [{ name: SAFETY_NET, status: "done", attempt: 1 }], gates: { [TASK_END]: { source: "auto" } } }));
    writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "T1a", tasks: [], commits: [], baseMerges: [{ sha: head, resolved: ["a.mjs"] }] }));
    recordGreenFullSuite(repo.dir, repo.ledgerPath);

    const ended = runPb(repo, ["task", "end"]);

    assert.equal(ended.code, 0, `the task ends: ${ended.stdout} ${ended.stderr}`);
    assert.deepEqual(repo.unit().baseMerges, [{ sha: head, resolved: ["a.mjs"], reviewed: { head } }]);
    assert.equal(handResolved(repo.unit()), null);
    const schema = JSON.parse(readFileSync(new URL("../../contracts/schemas/unit.schema.json", import.meta.url), "utf8"));
    assert.equal(schema.properties.baseMerges.items.properties.reviewed?.type, "object", "the unit schema names the record");
    assert.deepEqual(violations(schema, repo.unit()).filter((line) => line.startsWith("$.baseMerges")), [], "the merges validate against the unit schema");
  });

  // A merge made after the review task was written (pb run open took the moved base in) joined the review: its snapshot
  // listed it in merge-review.json, so the task's end records it reviewed too, and no second review is added after.
  test("its task's end records every merge its review was given, the ones that joined it too", async () => {
    const { handResolved } = await import("../../shared-node/publish.mjs");
    const repo = makeRepo();
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "merge"], { cwd: repo.dir });
    const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo.dir, encoding: "utf8" }).trim();
    const joined = "e".repeat(40);
    const title = `Mend 1 in T1a: review the files resolved by hand in the merge at ${head.slice(0, 7)}`;
    writeLedger(repo.ledgerPath, makeLedger({ seq: 1, task: title, taskType: "code_mend", stages: [{ name: SAFETY_NET, status: "done", attempt: 1 }], gates: { [TASK_END]: { source: "auto" } } }));
    writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "T1a", tasks: [], commits: [], baseMerges: [{ sha: head, resolved: ["a.mjs"] }, { sha: joined, resolved: ["b.mjs"] }] }));
    writeFileSync(join(repo.dir, ".pairingbuddy", "run", "merge-review.json"), JSON.stringify({ merges: [{ merge: head, files: [] }, { merge: joined, files: [] }] }));
    recordGreenFullSuite(repo.dir, repo.ledgerPath);

    const ended = runPb(repo, ["task", "end"]);

    assert.equal(ended.code, 0, `the task ends: ${ended.stdout} ${ended.stderr}`);
    assert.deepEqual(repo.unit().baseMerges.map(({ reviewed }) => reviewed), [{ head }, { head }]);
    assert.equal(handResolved(repo.unit()), null);
  });

  // Live: every lens said it could not run git, and the merge was still recorded as reviewed.
  test("its task's end leaves the merge unreviewed when lenses of its review could not see the files", async () => {
    const { handResolved } = await import("../../shared-node/publish.mjs");
    const repo = makeRepo();
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "merge"], { cwd: repo.dir });
    const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo.dir, encoding: "utf8" }).trim();
    const title = `Mend 1 in T1a: review the files resolved by hand in the merge at ${head.slice(0, 7)}`;
    const record = { stage: SAFETY_NET, attempt: 1, lenses: [], survivors: 0, refuted: 0, unrefuted: 0, uncovered: ["code"], unreviewed: ["code"] };
    writeLedger(repo.ledgerPath, makeLedger({ seq: 1, task: title, taskType: "code_mend", stages: [{ name: SAFETY_NET, status: "done", attempt: 1 }], gates: { [TASK_END]: { source: "auto" } }, lenses: { "safety-net": record } }));
    writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "T1a", tasks: [], commits: [], baseMerges: [{ sha: head, resolved: ["a.mjs"] }] }));
    recordGreenFullSuite(repo.dir, repo.ledgerPath);

    const ended = runPb(repo, ["task", "end"]);

    assert.equal(ended.code, 0, `the task ends: ${ended.stdout} ${ended.stderr}`);
    assert.deepEqual(repo.unit().baseMerges, [{ sha: head, resolved: ["a.mjs"] }]);
    assert.match(handResolved(repo.unit()), /a\.mjs/, "G:publish still holds the files for the human");
  });
});

// Live: a Mend resolved a merge's conflicts by hand inside its own task, its safety net reviewed that resolution, and pb
// still added a second Mend to review the same files. The Mend's end records the merge reviewed.
describe("a Mend that resolved a merge's conflicts by hand", () => {
  const gitIn = (dir, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" }).trim();

  // A repo whose task start is a commit before a merge whose conflict in a.mjs was resolved by hand in the merge commit.
  function mendRepo(record) {
    const repo = makeRepo();
    const write = (text) => writeFileSync(join(repo.dir, "a.mjs"), text);
    write("one\n");
    gitIn(repo.dir, "add", "a.mjs");
    gitIn(repo.dir, "commit", "-q", "-m", "base");
    gitIn(repo.dir, "checkout", "-q", "-b", "side");
    write("side\n");
    gitIn(repo.dir, "commit", "-q", "-am", "side");
    gitIn(repo.dir, "checkout", "-q", "-");
    write("unit\n");
    gitIn(repo.dir, "commit", "-q", "-am", "unit");
    const start = gitIn(repo.dir, "rev-parse", "HEAD");
    spawnSync("git", ["merge", "-q", "side"], { cwd: repo.dir });
    write("unit\nside\n");
    gitIn(repo.dir, "add", "a.mjs");
    gitIn(repo.dir, "commit", "-q", "--no-edit");
    const merge = gitIn(repo.dir, "rev-parse", "HEAD");
    const title = `Mend 2 in T1a: resolve the conflicts the merge of origin/main left at ${merge.slice(0, 7)}`;
    writeLedger(repo.ledgerPath, makeLedger({ seq: 1, task: title, taskType: "code_mend", stages: [{ name: SAFETY_NET, status: "done", attempt: 1 }], gates: { [TASK_END]: { source: "auto" } }, ...(record === null ? {} : { lenses: { "safety-net": record } }) }));
    writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "T1a", baseSha: start, tasks: [], commits: [], baseMerges: [{ sha: merge, resolved: ["a.mjs"] }] }));
    recordGreenFullSuite(repo.dir, repo.ledgerPath);
    return { repo, merge };
  }
  const SEEN = { stage: SAFETY_NET, attempt: 1, lenses: ["code"], survivors: 0, refuted: 0, unrefuted: 0, uncovered: [], unreviewed: [] };

  test("its safety net reviewed the resolution, so its end records the merge reviewed and no second Mend is due", async () => {
    const { handResolved } = await import("../../shared-node/publish.mjs");
    const { repo, merge } = mendRepo(SEEN);

    const ended = runPb(repo, ["task", "end"]);

    assert.equal(ended.code, 0, `the task ends: ${ended.stdout} ${ended.stderr}`);
    assert.deepEqual(repo.unit().baseMerges[0].reviewed, { head: merge });
    assert.equal(handResolved(repo.unit()), null);
  });

  test("a safety net whose lenses could not see the files leaves the merge for its review", () => {
    const { repo } = mendRepo({ ...SEEN, unreviewed: ["code"] });

    const ended = runPb(repo, ["task", "end"]);

    assert.equal(ended.code, 0, `the task ends: ${ended.stdout} ${ended.stderr}`);
    assert.equal(repo.unit().baseMerges[0].reviewed, undefined);
  });
});
