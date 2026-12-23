// Scenario: rework-cap, wired. The rule (shared-node/rework-cap.mjs) is where pb decides, so no prompt gets past it: pb
// run open records whether its task was born of a review and refuses one past the cap, G:task-end of a rework whose review
// left only what the review before it left sets those findings down as open notes, pb task end keeps the task's place in
// the row, and a rework the session settles is never turned into a note. Live case: Rework 3e to 3j, each opened from the
// last one's review.
import "./isolated-tmpdir.mjs";
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { settleQuestionInUnit } from "../../shared-node/unit-files.mjs";
import { sha256 } from "./tap-fixture.mjs";
import { pbJson } from "./pb-json.mjs";
import { violations } from "./schema-check.mjs";
import { recordGreenFullSuite } from "./ledger-fixture.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const TASK_END = "G:task-end";
const SAFETY_NET = "code-safety-net";
const CONFIG_TEXT = `${JSON.stringify({ runners: { pytest: { command: "pytest", test_directory: "tests", run_args: [] } }, default_runner: "pytest" })}\n`;
const FOLLOW_UP = "Rework 2 in PR 7: the cleanup keeps the branch";

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const ENDED = "2026-12-14T10:00:00.000Z";
const done = (title, over = {}) => ({ title, endedAt: ENDED, ...over });

function makeLedger(over = {}) {
  return {
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType: "bug_fix",
    owner: { sessionId: null, lastSeen: null }, task: FOLLOW_UP,
    plan: { path: "", title: "" }, configHash: sha256(CONFIG_TEXT),
    policy: { mode: "auto", source: "permission_mode" },
    stage: { name: SAFETY_NET, status: "done", runId: "wf_1", attempt: 1, startedAt: null },
    stages: [{ name: "intake", status: "done", attempt: 1 }, { name: "code-scenarios", status: "done", attempt: 1 }, { name: "code-tdd", status: "done", attempt: 1 }, { name: SAFETY_NET, status: "done", attempt: 1 }],
    gates: { "G:type": { source: "auto" }, "G:scenarios": { source: "auto" } }, tests: {}, commits: [], retries: {}, spend: { agents: 0, tokens: 0 },
    stop: null, needsHuman: null,
    ...over,
  };
}

function git(dir, ...args) {
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: dir });
}

// A repo on a unit branch with a unit open; with a run whose safety net is done (G:task-end due) unless ledger is null.
function makeRepo({ unit, ledger = {} }) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "rework-cap-")));
  tempDirs.push(dir);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  writeFileSync(join(dir, "README.md"), "x\n");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "base");
  execFileSync("git", ["checkout", "-q", "-b", "fix/cleanup"], { cwd: dir });
  mkdirSync(join(dir, ".pairingbuddy", "run"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), CONFIG_TEXT);
  const unitPath = join(dir, ".pairingbuddy", "run", "unit.json");
  writeFileSync(unitPath, JSON.stringify({ unit: null, plan: null, tracer: null, branch: "fix/cleanup", base: "main", baseSha: "b".repeat(40), configHash: "c".repeat(64), gitConfigHash: "d".repeat(64), commits: [], ...unit }));
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  const ledgerPath = join(taskDir, "ledger.json");
  if (ledger !== null) {
    mkdirSync(join(taskDir, "artifacts"), { recursive: true });
    writeLedger(ledgerPath, makeLedger(ledger));
  }
  return { dir, taskDir, ledgerPath, ledger: () => readLedger(ledgerPath), unit: () => JSON.parse(readFileSync(unitPath, "utf8")) };
}

function runPb(repo, args) {
  const { PAIRINGBUDDY_GATE_POLICY: _inherited, ...env } = process.env;
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], { cwd: repo.dir, env: { ...env, CLAUDE_PLUGIN_ROOT: ROOT, PAIRINGBUDDY_SOLO: "", CLAUDE_CODE_ENTRYPOINT: "" }, encoding: "utf8" });
  return { code: status, stdout, stderr };
}

const netKey = (role, item, round = 1) => `${SAFETY_NET}.${role}.${item}.r${round}.a1`;
const writeNet = (artifacts, key, body) => writeFileSync(join(artifacts, `${key}.json`), JSON.stringify({ pb_key: key, ambiguity: "", ...body }));
const LENSES = ["code", "tests", "existing-behaviour", "corpus-misalignment", "family"];
function reviewed(artifacts, findingsByLens) {
  for (const lens of LENSES) writeNet(artifacts, netKey("lens", lens), { findings: findingsByLens[lens] ?? [] });
  for (const lens of LENSES) (findingsByLens[lens] ?? []).forEach((_, i) => writeNet(artifacts, netKey("refuter", `${lens}-${i + 1}`), { finding_id: `${lens}-${i + 1}`, verdict: "survives", reason: "checked" }));
}

const RISK = { rule: "R", severity: "medium", kind: "risk", title: "the warning names the wrong file", claim: "The warning prints the plan path, not the record path.", where: "hooks/plan-record.mjs:40" };
const LOSES = { rule: "R", severity: "medium", kind: "risk", title: "branch -D force-deletes on a missing sha", claim: "git branch -D runs when the view has no head sha.", where: "cli/pb.mjs:3066", loses_work: true };

const REWORK_1 = "Rework 1 in PR 7: keep the branch";
const RISK_GIST = "the warning names the wrong file (hooks/plan-record.mjs:40)";
const LOSES_GIST = "branch -D force-deletes on a missing sha (cli/pb.mjs:3066)";
// The rework before the follow-up: its review left the same two findings the follow-up's review leaves again.
const REWORK_1_LEFT = { gate: TASK_END, task: REWORK_1, step: "the final review", ambiguity: `${REWORK_1} left two problems. Should they be reworked?`, findings: [RISK_GIST, LOSES_GIST], answer: "Rework them in this unit", answeredBy: "pb", answeredAt: ENDED, settled: "rework", rework: FOLLOW_UP };
const AT_FOLLOW_UP = { tasks: [done("Task 1: the cleanup"), done(REWORK_1, { fromReview: true })], questions: [REWORK_1_LEFT], openedFromReview: true };
const ofFollowUp = (unit) => unit.questions.filter(({ task }) => task === FOLLOW_UP);

describe("a follow-up whose review left only what the rework before it left opens no rework", () => {
  test("G:task-end sets its findings down as open notes, one line each, and passes", () => {
    const repo = makeRepo({ unit: AT_FOLLOW_UP });
    reviewed(join(repo.taskDir, "artifacts"), { code: [RISK, LOSES] });

    const passed = runPb(repo, ["gate", "eval"]);

    assert.equal(pbJson(passed.stdout).result, "auto-pass", `${passed.stdout} ${passed.stderr}`);
    const unit = repo.unit();
    assert.deepEqual(ofFollowUp(unit), [
      { kind: "note", gate: TASK_END, task: FOLLOW_UP, note: RISK_GIST },
      { kind: "note", gate: TASK_END, task: FOLLOW_UP, note: LOSES_GIST },
    ], "notes in the human's queue, and no question that a rework could settle");
    assert.equal(unit.autoReworked, undefined, "pb sends nothing to rework on its own");
    assert.equal(repo.ledger().gates[TASK_END].noted, 2);
    const schema = JSON.parse(readFileSync(join(ROOT, "contracts", "schemas", "unit.schema.json"), "utf8"));
    assert.deepEqual(violations(schema, unit), [], "the record validates against the unit schema");
  });

  test("a follow-up whose review left something new sets its findings aside as questions", () => {
    const repo = makeRepo({ unit: { ...AT_FOLLOW_UP, questions: [{ ...REWORK_1_LEFT, findings: [LOSES_GIST] }] } });
    reviewed(join(repo.taskDir, "artifacts"), { code: [RISK] });

    assert.equal(pbJson(runPb(repo, ["gate", "eval"]).stdout).result, "auto-pass");
    assert.deepEqual(ofFollowUp(repo.unit()).map(({ kind, findings }) => [kind, findings]), [[undefined, [RISK_GIST]]], "one question, keeping its finding, and no note");
  });

  test("the first rework's review still sets its findings aside as questions", () => {
    const repo = makeRepo({ unit: { tasks: [done("Task 1: the cleanup")], openedFromReview: true } });
    reviewed(join(repo.taskDir, "artifacts"), { code: [RISK] });

    assert.equal(pbJson(runPb(repo, ["gate", "eval"]).stdout).result, "auto-pass");
    assert.deepEqual(repo.unit().questions.map(({ kind }) => kind), [undefined], "one question, and no note");
  });

  test("pb task end then keeps the follow-up's place in the row, and nothing carries its findings back as a question", () => {
    const repo = makeRepo({ unit: AT_FOLLOW_UP });
    reviewed(join(repo.taskDir, "artifacts"), { code: [RISK] });
    assert.equal(pbJson(runPb(repo, ["gate", "eval"]).stdout).result, "auto-pass");
    recordGreenFullSuite(repo.dir, repo.ledgerPath);

    const ended = runPb(repo, ["task", "end"]);
    assert.equal(ended.code, 0, `${ended.stdout} ${ended.stderr}`);
    runPb(repo, ["status"]);

    const unit = repo.unit();
    assert.equal(unit.tasks.at(-1).fromReview, true);
    assert.match(unit.tasks.at(-1).endedAt, /^\d{4}-\d\d-\d\dT/);
    assert.equal(unit.openedFromReview, undefined, "the run's mark moved onto its task record");
    assert.deepEqual(ofFollowUp(unit).map(({ kind }) => kind), ["note"], "the note stays a note");
  });
});

describe("pb run open", () => {
  const writeTask = (repo) => writeFileSync(join(repo.dir, ".pairingbuddy", "task.json"), JSON.stringify({ description: "Rework 3 in PR 7: the warning names the record path" }));

  test("refuses a rework of a follow-up whose review left only what the rework before it left, naming its open notes and the publish run", () => {
    const repo = makeRepo({ unit: { tasks: [...AT_FOLLOW_UP.tasks, done(FOLLOW_UP, { fromReview: true })], questions: [{ ...REWORK_1_LEFT, findings: [RISK_GIST] }, { kind: "note", gate: TASK_END, task: FOLLOW_UP, note: RISK_GIST }] }, ledger: null });
    writeTask(repo);

    const refused = runPb(repo, ["run", "open", "--kind", "code"]);

    assert.equal(refused.code, 1, `${refused.stdout} ${refused.stderr}`);
    assert.match(refused.stderr, /left only findings a rework before it already had/);
    assert.match(refused.stderr, /open notes on the unit \(1 of them\)/);
    assert.match(refused.stderr, /pb\.mjs run open --kind publish/);
    assert.equal(existsSync(repo.taskDir), false, "no run was opened");
  });

  test("opens the follow-up, marked as born of a review", () => {
    const repo = makeRepo({ unit: { tasks: AT_FOLLOW_UP.tasks, questions: [{ gate: TASK_END, task: "Rework 1 in PR 7: keep the branch", step: "the final review", ambiguity: "A real problem. Should they be reworked?" }] }, ledger: null });
    writeTask(repo);

    const opened = runPb(repo, ["run", "open", "--kind", "code"]);

    assert.equal(opened.code, 0, `${opened.stdout} ${opened.stderr}`);
    assert.equal(repo.unit().openedFromReview, true);
  });
});

describe("the session settling pb's own rework answer once the row ended", () => {
  test("adds the rework task: an explicit settle is never turned into a note", () => {
    const repo = makeRepo({ unit: { unit: "T1a", plan: "docs/plan.md", tasks: [...AT_FOLLOW_UP.tasks, done(FOLLOW_UP, { fromReview: true })], questions: [{ gate: TASK_END, task: FOLLOW_UP, step: "the final review", ambiguity: "A problem that can lose your work: branch -D force-deletes on a missing sha (cli/pb.mjs:3066). Should it be reworked?", answer: "Rework them in this unit", answeredBy: "pb", answeredAt: ENDED }] }, ledger: null });
    mkdirSync(join(repo.dir, "docs"));
    const plan = "# Plan\n\n## Tasks\n\n### Tracer 1: T\n\n#### PR: T1a\n\n- [x] **Task 1: the cleanup**\n";
    writeFileSync(join(repo.dir, "docs", "plan.md"), plan);

    const settled = settleQuestionInUnit(repo.dir, 1, "rework");

    assert.equal(settled.settled, "rework");
    assert.equal(settled.noted, undefined);
    assert.match(readFileSync(join(repo.dir, "docs", "plan.md"), "utf8"), /- \[ \] \*\*Rework 1 in T1a: A problem that can lose your work/, "the task was added to the plan");
    assert.equal(repo.unit().questions[0].settled, "rework");
    assert.equal(repo.unit().questions.length, 1, "no note was added");
  });
});
