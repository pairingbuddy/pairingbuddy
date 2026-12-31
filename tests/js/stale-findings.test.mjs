// Scenario: stale-findings. A review's findings, the refactor's outcome and the questions they raise are judged once, when
// the review or step ran, and later commits (the safety net's own fix, a later task) can fix them. Seen live: three rework
// questions pointed at findings that later commits had already fixed. pb judges each again against HEAD before it raises
// a rework or a question: a finding whose own lines changed since it was judged, with the full suite green on HEAD, was
// fixed by a later commit.
import "./isolated-tmpdir.mjs";
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { placeChanged, placeOf } from "../../shared-node/stale-findings.mjs";
import { taskEndProblem } from "../../shared-node/preconditions.mjs";
import { FIXED_LATER_ANSWER, rejudgeQuestions } from "../../shared-node/questions.mjs";
import { unitSummary } from "../../shared-node/unit-summary.mjs";
import { sha256 } from "./tap-fixture.mjs";
import { pbJson } from "./pb-json.mjs";
import { violations } from "./schema-check.mjs";
import { recordGreenFullSuite } from "./ledger-fixture.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const SAFETY_NET = "code-safety-net";
const CONFIG_TEXT = '{"runners":{}}\n';
const PY_CONFIG = `${JSON.stringify({ runners: { py: { command: "pytest -q", test_directory: ".", run_args: [] } }, default_runner: "py" })}\n`;
const TASK = "Task 7: Totals count quantity";

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

describe("where a finding points", () => {
  test("a file and one line", () => {
    assert.deepEqual(placeOf("cart.py:3"), { file: "cart.py", from: 3, to: 3 });
  });

  test("a file and a line range", () => {
    assert.deepEqual(placeOf("src/a/b.mjs:10-20"), { file: "src/a/b.mjs", from: 10, to: 20 });
  });

  test("a file alone", () => {
    assert.deepEqual(placeOf("cart.py"), { file: "cart.py", from: null, to: null });
  });

  test("nothing to go by", () => {
    assert.equal(placeOf(""), null);
    assert.equal(placeOf(undefined), null);
    assert.equal(placeOf("the whole task"), null);
  });
});

describe("whether a later change reached that place", () => {
  const diff = (hunks) => ["diff --git a/cart.py b/cart.py", "--- a/cart.py", "+++ b/cart.py", ...hunks].join("\n");

  test("a change on the finding's line reached it", () => {
    assert.equal(placeChanged({ file: "cart.py", from: 3, to: 3 }, diff(["@@ -3 +3 @@", "-a", "+b"])), true);
  });

  test("a change a few lines off still reached it", () => {
    assert.equal(placeChanged({ file: "cart.py", from: 3, to: 3 }, diff(["@@ -5,2 +5,2 @@"])), true);
  });

  test("a change far from the finding's lines did not", () => {
    assert.equal(placeChanged({ file: "cart.py", from: 3, to: 3 }, diff(["@@ -40,2 +40,3 @@"])), false);
  });

  test("any change reaches a finding that names no lines", () => {
    assert.equal(placeChanged({ file: "cart.py", from: null, to: null }, diff(["@@ -40,2 +40,3 @@"])), true);
  });

  test("no change at all reached nothing", () => {
    assert.equal(placeChanged({ file: "cart.py", from: null, to: null }, ""), false);
  });

  test("a deleted file reached every finding in it", () => {
    assert.equal(placeChanged({ file: "cart.py", from: 3, to: 3 }, "diff --git a/cart.py b/cart.py\ndeleted file mode 100644\n@@ -1,12 +0,0 @@"), true);
  });
});

// ---------- G:task-end under auto, a unit open ----------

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

const git = (dir, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" }).trim();
const LINES = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
const cartWith = (changes) => `${LINES.map((line, i) => changes[i + 1] ?? line).join("\n")}\n`;

// A repo with the reviewed code at one commit (the review's head) and a later commit that changed the lines given.
// laterFiles: other files the later commit writes; config: the test config the run opened with.
function makeRepo({ ledger = {}, unit = { unit: "T1a", tasks: [], commits: [] }, laterChange = { 3: "fixed line 3" }, laterFiles = {}, config = CONFIG_TEXT, green = true } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "stale-findings-")));
  tempDirs.push(dir);
  execFileSync("git", ["init", "-q"], { cwd: dir });
  writeFileSync(join(dir, ".gitignore"), ".pairingbuddy/\n");
  writeFileSync(join(dir, "cart.py"), cartWith({}));
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "reviewed");
  const reviewedHead = git(dir, "rev-parse", "HEAD");
  if (laterChange !== null || Object.keys(laterFiles).length > 0) {
    if (laterChange !== null) writeFileSync(join(dir, "cart.py"), cartWith(laterChange));
    for (const [file, text] of Object.entries(laterFiles)) writeFileSync(join(dir, file), text);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "later fix");
  }
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), config);
  const ledgerPath = join(taskDir, "ledger.json");
  writeLedger(ledgerPath, makeLedger({ configHash: sha256(config), subjects: [{ stage: SAFETY_NET, attempt: 1, pieces: [], head: reviewedHead }], ...ledger }));
  if (green) recordGreenFullSuite(dir, ledgerPath);
  const unitPath = join(dir, ".pairingbuddy", "run", "unit.json");
  if (unit !== null) writeFileSync(unitPath, JSON.stringify(unit));
  return { dir, taskDir, ledgerPath, reviewedHead, ledger: () => readLedger(ledgerPath), unit: () => JSON.parse(readFileSync(unitPath, "utf8")) };
}

function gateEval(repo) {
  const { PAIRINGBUDDY_GATE_POLICY: _inherited, ...env } = process.env;
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, "gate", "eval"], { cwd: repo.dir, env: { ...env, CLAUDE_PLUGIN_ROOT: ROOT, PAIRINGBUDDY_SOLO: "", CLAUDE_CODE_ENTRYPOINT: "" }, encoding: "utf8" });
  assert.equal(status, 0, `pb gate eval exits 0: ${stdout} ${stderr}`);
  return pbJson(stdout);
}

const netKey = (role, item, round = 1) => `${SAFETY_NET}.${role}.${item}.r${round}.a1`;
const writeNet = (artifacts, key, body) => writeFileSync(join(artifacts, `${key}.json`), JSON.stringify({ pb_key: key, ambiguity: "", ...body }));
const LENSES = ["code", "tests", "existing-behaviour", "corpus-misalignment", "family"];

const RISK = { rule: "R", severity: "medium", kind: "risk", title: "order_total ignores quantity", claim: "order_total sums prices and never multiplies by quantity.", where: "cart.py:3" };
const OTHER = { rule: "R", severity: "medium", kind: "risk", title: "discount applies twice", claim: "The discount is taken off twice.", where: "cart.py:20" };

// One safety-net round whose findings all survive; check is the review's one fix's course check, in round 2.
function reviewed(artifacts, findingsByLens, check = null) {
  for (const lens of LENSES) writeNet(artifacts, netKey("lens", lens), { findings: findingsByLens[lens] ?? [] });
  if (check === null) return;
  writeNet(artifacts, netKey("fix", "g1", 2), { commit_subject: "fix", files_changed: ["cart.py"], approach: "fix" });
  writeNet(artifacts, netKey("course-checker", "g1", 2), check);
}

// A fix its check did not find better, which pb rolled back: every finding was left as is.
const rolledBack = { ledger: { fixes: { rollbacks: [{ key: netKey("fix", "g1", 2), kind: "commit", ref: null, sha: null, base: null }] } } };
const REJECTED = { finding_id: "code-1", verdict: "wrong-direction", mistake: "changed-behaviour", what_went_wrong: "it moved away" };

describe("the review's findings are judged against HEAD before a rework or a question", () => {
  test("a partial fix answered every finding but the one its check named: only that one is queued", () => {
    const repo = makeRepo({ laterChange: null });
    reviewed(join(repo.taskDir, "artifacts"), { code: [RISK], tests: [OTHER] }, { finding_id: "tests-1", verdict: "wrong-direction", mistake: "missed-finding", what_went_wrong: "it missed the discount" });

    assert.equal(gateEval(repo).result, "auto-pass");

    const texts = (repo.unit().questions ?? []).map(({ ambiguity }) => ambiguity).join(" | ");
    assert.match(texts, /discount applies twice/, "the missed finding is queued");
    assert.doesNotMatch(texts, /order_total ignores quantity/, "the finding the kept fix answered is not");
  });

  test("a finding left as is whose lines a later commit changed, with the suite green on HEAD, raises nothing", () => {
    const repo = makeRepo({ ...rolledBack });
    reviewed(join(repo.taskDir, "artifacts"), { code: [RISK] }, REJECTED);

    assert.equal(gateEval(repo).result, "auto-pass");

    assert.deepEqual(repo.unit().questions ?? [], [], "no rework question for a finding already fixed");
    const [accepted] = repo.unit().acceptedFindings;
    assert.match(accepted.finding, /order_total ignores quantity/);
    assert.match(accepted.note, /fixed by a later commit/);
  });

  test("a later commit that changed other lines leaves the finding standing", () => {
    const repo = makeRepo({ ...rolledBack, laterChange: { 28: "unrelated" } });
    reviewed(join(repo.taskDir, "artifacts"), { code: [RISK] }, REJECTED);

    assert.equal(gateEval(repo).result, "auto-pass");

    assert.match(repo.unit().questions[0].ambiguity, /order_total ignores quantity/);
  });

  test("with no green suite on HEAD the finding stands, whatever changed", () => {
    const repo = makeRepo({ ...rolledBack, green: false });
    reviewed(join(repo.taskDir, "artifacts"), { code: [RISK] }, REJECTED);

    assert.equal(gateEval(repo).result, "auto-pass");

    assert.match(repo.unit().questions[0].ambiguity, /order_total ignores quantity/);
  });

  test("outside auto the human is not asked about a finding a later commit fixed", () => {
    const repo = makeRepo({ ...rolledBack, ledger: { ...rolledBack.ledger, policy: { mode: "default", source: "permission_mode" } } });
    reviewed(join(repo.taskDir, "artifacts"), { code: [RISK] }, REJECTED);

    const asked = gateEval(repo);

    assert.doesNotMatch(asked.reason ?? "", /order_total ignores quantity/);
  });

  test("a queued finding carries where it points and the HEAD it was judged at, so the end can judge it again", () => {
    const unit = { unit: "T1a", plan: "docs/plans/p.md", tracer: "T1a", gitConfigHash: "d".repeat(64), branch: "feat/x", base: "main", baseSha: "b".repeat(40), configHash: "c".repeat(64), tasks: [], commits: [] };
    const repo = makeRepo({ ...rolledBack, unit, laterChange: { 28: "unrelated" } });
    reviewed(join(repo.taskDir, "artifacts"), { code: [RISK] }, REJECTED);

    assert.equal(gateEval(repo).result, "auto-pass");

    const [question] = repo.unit().questions;
    assert.deepEqual(question.places, [{ where: "cart.py:3", since: repo.reviewedHead }]);
    const schema = JSON.parse(readFileSync(new URL("../../contracts/schemas/unit.schema.json", import.meta.url), "utf8"));
    assert.deepEqual(violations(schema, repo.unit()), [], "the record validates against the unit schema");
  });
});

// The other way round: a finding the review called fixed is a claim, and the task ends only when the change since the
// review reached the place it points at. Live: two findings were reported fixed while the file they named was untouched.
describe("a finding the review called fixed is checked against the diff before the task ends", () => {
  const MISSED_OTHER = { finding_id: "tests-1", verdict: "wrong-direction", mistake: "missed-finding", what_went_wrong: "it missed the discount" };

  test("one whose place nothing changed since the review refuses the end, naming it", () => {
    const repo = makeRepo({ laterChange: null });
    reviewed(join(repo.taskDir, "artifacts"), { code: [RISK], tests: [OTHER] }, MISSED_OTHER);

    assert.match(taskEndProblem(repo.dir, repo.ledger()) ?? "", /order_total ignores quantity \(cart\.py:3\)/);
  });

  test("one whose place the change reached lets the task end", () => {
    const repo = makeRepo();
    reviewed(join(repo.taskDir, "artifacts"), { code: [RISK], tests: [OTHER] }, MISSED_OTHER);

    assert.equal(taskEndProblem(repo.dir, repo.ledger()), null);
  });

  // Live: a fix changed orders-queue.ts at other lines than the finding's, and its test file, and the end refused it.
  test("one whose file the change reached at other lines lets the task end", () => {
    const repo = makeRepo({ laterChange: { 28: "fixed elsewhere" } });
    reviewed(join(repo.taskDir, "artifacts"), { code: [RISK], tests: [OTHER] }, MISSED_OTHER);

    assert.equal(taskEndProblem(repo.dir, repo.ledger()), null);
  });

  test("one whose file's own test file the change reached lets the task end", () => {
    const repo = makeRepo({ laterChange: null, laterFiles: { "test_cart.py": "def test_quantity(): pass\n" }, config: PY_CONFIG });
    reviewed(join(repo.taskDir, "artifacts"), { code: [RISK], tests: [OTHER] }, MISSED_OTHER);

    assert.equal(taskEndProblem(repo.dir, repo.ledger()), null);
  });

  test("a change to other files only, or to another file's test, leaves the claim unbacked", () => {
    const repo = makeRepo({ laterChange: null, laterFiles: { "orders.py": "x = 1\n", "test_orders.py": "def test_orders(): pass\n" }, config: PY_CONFIG });
    reviewed(join(repo.taskDir, "artifacts"), { code: [RISK], tests: [OTHER] }, MISSED_OTHER);

    assert.match(taskEndProblem(repo.dir, repo.ledger()) ?? "", /order_total ignores quantity \(cart\.py:3\)/);
  });
});

describe("the refactor's outcome is judged against HEAD", () => {
  const scope = (artifacts) => writeFileSync(join(artifacts, "code-refactor-scope.scope-refactoring.-.r1.a1.json"), JSON.stringify({ pb_key: "code-refactor-scope.scope-refactoring.-.r1.a1", ambiguity: "", code_issues: [{ file: "cart.py", line: 3, issue_type: "duplication", description: "the total is worked out twice" }], test_issues: [] }));
  const leftAt = (head) => ({ checkpoints: [{ step: "refactor-step", stage: "code-refactor-apply", key: "code-refactor-apply.refactor-code.step1.r1.a1", attempt: 1, leftAsIs: { refused: "refused 3 times", head } }] });
  const stagesWithRefactor = [{ name: "code-refactor-scope", status: "done", attempt: 1 }, { name: "code-refactor-apply", status: "done", attempt: 1 }, ...makeLedger().stages];

  test("a step left undone whose lines a later commit changed, with the suite green on HEAD, is no longer undone", () => {
    const repo = makeRepo({ laterChange: { 3: "one total" } });
    writeLedger(repo.ledgerPath, { ...repo.ledger(), stages: stagesWithRefactor, ...leftAt(repo.reviewedHead) });
    const artifacts = join(repo.taskDir, "artifacts");
    scope(artifacts);
    reviewed(artifacts, {});

    assert.equal(gateEval(repo).result, "auto-pass");

    assert.deepEqual(repo.unit().questions ?? [], [], "no question for a refactoring step already done");
  });

  test("a step left undone that nothing since reached is still asked about", () => {
    const repo = makeRepo({ laterChange: { 28: "unrelated" } });
    writeLedger(repo.ledgerPath, { ...repo.ledger(), stages: stagesWithRefactor, ...leftAt(repo.reviewedHead) });
    const artifacts = join(repo.taskDir, "artifacts");
    scope(artifacts);
    reviewed(artifacts, {});

    assert.equal(gateEval(repo).result, "auto-pass");

    assert.match(repo.unit().questions[0].ambiguity, /step1/);
  });
});

// ---------- the unit's questions, judged again at the end ----------

describe("a question about a finding a later commit fixed is closed before it is settled or asked", () => {
  const question = (over = {}) => ({ gate: "G:task-end", task: TASK, step: "the final review", ambiguity: "order_total ignores quantity (cart.py:3). Should it be reworked?", places: [{ where: "cart.py:3", since: "a".repeat(40) }], ...over });
  const fixedEverywhere = () => true;

  test("an open question whose every place changed is answered by pb as fixed, and kept", () => {
    const { unit, closed } = rejudgeQuestions({ questions: [question()] }, fixedEverywhere, { head: "b".repeat(40), at: "2026-12-23T00:00:00.000Z" });

    assert.equal(closed, 1);
    assert.equal(unit.questions[0].answer, FIXED_LATER_ANSWER);
    assert.equal(unit.questions[0].answeredBy, "pb");
    assert.equal(unit.questions[0].settled, "keep", "a kept answer is never a rework");
    assert.equal(unit.questions[0].fixedAt, "b".repeat(40));
  });

  test("a question pb answered rework, not settled yet, is closed too: no rework is raised for it", () => {
    const { unit } = rejudgeQuestions({ questions: [question({ answer: "Rework them in this unit", answeredBy: "pb" })] }, fixedEverywhere, { head: "b".repeat(40) });

    assert.equal(unit.questions[0].answer, FIXED_LATER_ANSWER);
    assert.equal(unit.questions[0].settled, "keep");
  });

  test("the human's own answer, or a rework already settled, is never touched", () => {
    const human = question({ answer: "Rework it, and add a test" });
    const settled = question({ answer: "Rework them in this unit", answeredBy: "pb", settled: "rework", rework: "Rework 1" });

    const { unit, closed } = rejudgeQuestions({ questions: [human, settled] }, fixedEverywhere, { head: "b".repeat(40) });

    assert.equal(closed, 0);
    assert.deepEqual(unit.questions, [human, settled]);
  });

  test("a question with one place still standing stays open", () => {
    const two = question({ places: [{ where: "cart.py:3", since: "a".repeat(40) }, { where: "cart.py:20", since: "a".repeat(40) }] });

    const { closed } = rejudgeQuestions({ questions: [two] }, ({ where }) => where === "cart.py:3", { head: "b".repeat(40) });

    assert.equal(closed, 0);
  });

  test("a question that names no place is never judged fixed", () => {
    const { closed } = rejudgeQuestions({ questions: [question({ places: undefined })] }, fixedEverywhere, { head: "b".repeat(40) });

    assert.equal(closed, 0);
  });

  test("the pull request's lenses never read a question a later commit closed as a doubt", () => {
    const { unit } = rejudgeQuestions({ unit: "T1a", tasks: [], questions: [question()] }, fixedEverywhere, { head: "b".repeat(40) });

    assert.deepEqual(unitSummary(unit).questions, []);
  });

  test("gate eval closes an earlier task's question whose finding a later commit fixed", () => {
    const repo = makeRepo({ unit: { unit: "T1a", tasks: [], commits: [], questions: [] } });
    writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "T1a", tasks: [], commits: [], questions: [question({ task: "Task 6: an earlier task", places: [{ where: "cart.py:3", since: repo.reviewedHead }] })] }));
    reviewed(join(repo.taskDir, "artifacts"), {});

    assert.equal(gateEval(repo).result, "auto-pass");

    const [closedOne] = repo.unit().questions;
    assert.equal(closedOne.answer, FIXED_LATER_ANSWER);
    assert.equal(closedOne.settled, "keep");
  });
});

// ---------- a decided rework at a task end refused for an unbacked fix ----------

// Live: pb task end refused on a finding the review called fixed that HEAD does not back. Status offered its way out (name
// one rework with pb question add --recommend); pb decided it "Do as recommended" under auto, and nothing moved: no step
// was handed the rework, and the same offer and the same refusal came back. An accepted answer is work wherever status
// offers that way out: it goes to the stage what it changes names (workRoute), and the task end is judged after it.
describe("a rework decided at a task end refused for an unbacked fix is the next step", () => {
  const MISSED_OTHER = { finding_id: "tests-1", verdict: "wrong-direction", mistake: "missed-finding", what_went_wrong: "it missed the discount" };
  const pbIn = (repo, ...args) => {
    const { PAIRINGBUDDY_GATE_POLICY: _inherited, ...env } = process.env;
    return spawnSync(process.execPath, [CLI, ...args], { cwd: repo.dir, env: { ...env, CLAUDE_PLUGIN_ROOT: ROOT, PAIRINGBUDDY_SOLO: "", CLAUDE_CODE_ENTRYPOINT: "" }, encoding: "utf8" });
  };
  const actionOf = (repo) => pbJson(pbIn(repo, "status", "--action", "--json").stdout).action;
  const refusedOrders = ({ tasks = [{ title: "Task 6: Orders list" }] } = {}) => {
    const repo = makeRepo({ laterChange: null, ledger: { stages: [{ name: "intake", status: "done", attempt: 1 }, ...makeLedger().stages], gates: { "G:type": { source: "auto" }, "G:scenarios": { source: "auto" }, "G:task-end": { source: "auto" } } } });
    // An earlier task of the unit ended green, so the unit has work to settle with and can be parked; with none it cannot.
    writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "orders", tasks: tasks.map((task) => ({ ...task, headSha: repo.reviewedHead })), commits: [] }));
    reviewed(join(repo.taskDir, "artifacts"), { code: [RISK], tests: [OTHER] }, MISSED_OTHER);
    assert.match(taskEndProblem(repo.dir, repo.ledger()) ?? "", /order_total ignores quantity/, "the task end is refused");
    assert.match(actionOf(repo), /question add --recommend/, "status offers the way out");
    return repo;
  };
  const decide = (repo, ...flags) => {
    const added = pbIn(repo, "question", "add", ...flags, "--recommend", "multiply each order line by its quantity", "--text", "order_total", "ignores", "quantity.");
    assert.equal(added.status, 0, added.stderr);
  };

  test("a repair goes to the safety net's fixer, and the task end is judged again after it", () => {
    const repo = refusedOrders();

    decide(repo);

    const action = actionOf(repo);
    assert.match(action, new RegExp(SAFETY_NET), action);
    assert.doesNotMatch(action, /question add --recommend|--skip|unit park/, action);
    assert.ok(repo.ledger().tests.edgeGaps.some(({ text }) => text === "multiply each order line by its quantity"), "the rework is an item");
    writeFileSync(join(repo.dir, "cart.py"), cartWith({ 3: "total = sum(line.price * line.quantity)" }));
    git(repo.dir, "commit", "-q", "-am", "fix order_total");
    const sent = repo.ledger();
    assert.equal(sent.gates["G:task-end"], undefined, "the task end's gate is judged again");
    writeLedger(repo.ledgerPath, { ...sent, gates: { ...sent.gates, "G:task-end": { source: "auto" } }, stage: { ...sent.stage, status: "done" }, stages: sent.stages.map((s) => ({ ...s, status: "done" })) });
    assert.equal(taskEndProblem(repo.dir, repo.ledger()), null);
    assert.match(actionOf(repo), /Run .* task end\./, "the task end is named again once the fix is in");
  });

  // With no earlier task the unit cannot be parked: the offer and the taking are one rule, so status still offers the
  // rework pb would take, and the run never waits on the human for it.
  test("with no park possible, status offers the rework and a decided one names its stage", () => {
    const repo = refusedOrders({ tasks: [] });

    decide(repo);

    const action = actionOf(repo);
    assert.match(action, new RegExp(SAFETY_NET), action);
    assert.doesNotMatch(action, /Nothing can go on without the human|question add --recommend/, action);
  });

  test("a hold only the human moves offers no rework, and pb takes none there", () => {
    const repo = refusedOrders({ tasks: [] });
    writeLedger(repo.ledgerPath, { ...repo.ledger(), stop: { code: "human-stopped", reason: "human-stopped: the human stopped the run", seq: 9 } });
    assert.doesNotMatch(actionOf(repo), /question add --recommend/);

    decide(repo);

    assert.equal(repo.ledger().stop.code, "human-stopped", "the human's stop stands");
    assert.ok(!(repo.ledger().tests?.edgeGaps ?? []).some(({ text }) => text === "multiply each order line by its quantity"), "no item was taken");
  });

  test("a behaviour change goes to the build", () => {
    const repo = refusedOrders();

    decide(repo, "--new-behaviour");

    const action = actionOf(repo);
    assert.match(action, /code-tdd/, action);
    assert.doesNotMatch(action, /question add --recommend|--skip|unit park/, action);
  });
});
