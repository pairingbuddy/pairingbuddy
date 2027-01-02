// Scenario: rework limits, wired. The rules (shared-node/rework-limits.mjs) are where pb decides, so no prompt gets past
// them: G:task-end records each task end in the unit's rework ledger and sends to another round only what may have one;
// at a limit what is left becomes one follow-up unit in the plan, named in the draft's notes; a follow-up goes on under the
// unit's ledger, holds to what it carries and never opens another; a rework anybody settles past the ceiling is a doubt;
// and pb run open refuses a rework round past the ceiling. Synthetic findings and plans.
import "./isolated-tmpdir.mjs";
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { parsePlan } from "../../shared-node/plan.mjs";
import { findingPrint } from "../../shared-node/rework-limits.mjs";
import { settleQuestionInUnit } from "../../shared-node/unit-files.mjs";
import { sha256 } from "./tap-fixture.mjs";
import { pbJson } from "./pb-json.mjs";
import { violations } from "./schema-check.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const TASK_END = "G:task-end";
const SAFETY_NET = "code-safety-net";
const CONFIG_TEXT = `${JSON.stringify({ runners: { pytest: { command: "pytest", test_directory: "tests", run_args: [] } }, default_runner: "pytest" })}\n`;
const ENDED = "2026-12-14T10:00:00.000Z";
const PLAN = "# Plan\n\n## Tasks\n\n### Tracer 1: T\n\n#### PR: T1a\n\n- [ ] **Task 1: the cleanup**\n\n#### PR: T1b\n\nDepends on: T1a\n\n- [ ] **Task 2: the report**\n";

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const done = (title, over = {}) => ({ title, endedAt: ENDED, ...over });

function makeLedger(over = {}) {
  return {
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType: "bug_fix",
    owner: { sessionId: null, lastSeen: null }, task: "Task 1: the cleanup",
    plan: { path: "", title: "" }, configHash: sha256(CONFIG_TEXT),
    policy: { mode: "auto", source: "permission_mode" },
    stage: { name: SAFETY_NET, status: "done", runId: "wf_1", attempt: 1, startedAt: null },
    stages: [{ name: "intake", status: "done", attempt: 1 }, { name: "code-scenarios", status: "done", attempt: 1 }, { name: "code-tdd", status: "done", attempt: 1 }, { name: SAFETY_NET, status: "done", attempt: 1 }],
    gates: { "G:type": { source: "auto" }, "G:scenarios": { source: "auto" } }, tests: {}, commits: [], retries: {}, spend: { agents: 4, tokens: 0 },
    stop: null, needsHuman: null,
    ...over,
  };
}

function git(dir, ...args) {
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: dir });
}

// A repo on a unit branch with unit T1a of docs/plan.md open, its rework ledger as given, and a run whose safety net is
// done (G:task-end due) unless ledger is null.
function makeRepo({ unit = {}, ledger = {}, rework = null, plan = PLAN }) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "rework-limits-")));
  tempDirs.push(dir);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  writeFileSync(join(dir, "README.md"), "x\n");
  mkdirSync(join(dir, "src"));
  for (const file of ["totals.py", "parse.py", "util.py"]) writeFileSync(join(dir, "src", file), "x\n");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "base");
  execFileSync("git", ["checkout", "-q", "-b", "fix/cleanup"], { cwd: dir });
  mkdirSync(join(dir, ".pairingbuddy", "run"), { recursive: true });
  mkdirSync(join(dir, "docs"));
  writeFileSync(join(dir, "docs", "plan.md"), plan);
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), CONFIG_TEXT);
  if (rework !== null) writeFileSync(join(dir, ".pairingbuddy", "run", "rework-ledger.json"), JSON.stringify({ units: rework }));
  const unitPath = join(dir, ".pairingbuddy", "run", "unit.json");
  writeFileSync(unitPath, JSON.stringify({ unit: "T1a", plan: "docs/plan.md", tracer: null, branch: "fix/cleanup", base: "main", baseSha: "b".repeat(40), configHash: "c".repeat(64), gitConfigHash: "d".repeat(64), commits: [], tasks: [], ...unit }));
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  const ledgerPath = join(taskDir, "ledger.json");
  if (ledger !== null) {
    mkdirSync(join(taskDir, "artifacts"), { recursive: true });
    writeLedger(ledgerPath, makeLedger(ledger));
  }
  return {
    dir, taskDir, ledgerPath,
    ledger: () => readLedger(ledgerPath),
    unit: () => JSON.parse(readFileSync(unitPath, "utf8")),
    plan: () => readFileSync(join(dir, "docs", "plan.md"), "utf8"),
    rework: () => JSON.parse(readFileSync(join(dir, ".pairingbuddy", "run", "rework-ledger.json"), "utf8")).units,
  };
}

function runPb(repo, args) {
  const { PAIRINGBUDDY_GATE_POLICY: _inherited, ...env } = process.env;
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], { cwd: repo.dir, env: { ...env, CLAUDE_PLUGIN_ROOT: ROOT, PAIRINGBUDDY_SOLO: "", CLAUDE_CODE_ENTRYPOINT: "" }, encoding: "utf8" });
  return { code: status, stdout, stderr };
}

const netKey = (role, item, round = 1) => `${SAFETY_NET}.${role}.${item}.r${round}.a1`;
const writeNet = (artifacts, key, body) => writeFileSync(join(artifacts, `${key}.json`), JSON.stringify({ pb_key: key, ambiguity: "", ...body }));
const LENSES = ["code", "tests", "existing-behaviour", "corpus-misalignment", "family"];
function reviewed(repo, findings) {
  const artifacts = join(repo.taskDir, "artifacts");
  for (const lens of LENSES) writeNet(artifacts, netKey("lens", lens), { findings: lens === "code" ? findings : [] });
  findings.forEach((_, i) => writeNet(artifacts, netKey("refuter", `code-${i + 1}`), { finding_id: `code-${i + 1}`, verdict: "survives", reason: "checked" }));
}

const SERIOUS = { rule: "R", severity: "high", kind: "fix-here", title: "totals drop the last row", claim: "The loop stops one row early.", where: "src/totals.py:12" };
const MESSY = { rule: "R", severity: "medium", kind: "fix-here", title: "the parser repeats the date block", claim: "The same block is copied twice.", where: "src/parse.py:30" };
const STYLE = { rule: "R", severity: "low", kind: "fix-here", title: "a helper name reads oddly", claim: "The name says nothing.", where: "src/util.py:4" };
const gistOf = ({ title, where }) => `${title} (${where})`;
const entry = (kind, findings, { agents = 4, sent = findings, task = `${kind} task` } = {}) => ({ task, kind, agents, findings: findings.map(findingPrint), sent: sent.map(findingPrint) });

describe("G:task-end records each task end and sends on what may have another round", () => {
  test("the first review: every finding goes to one rework question, and the ledger keeps the build's entry", () => {
    const repo = makeRepo({});
    reviewed(repo, [SERIOUS, MESSY, STYLE]);

    const passed = runPb(repo, ["gate", "eval"]);

    assert.equal(pbJson(passed.stdout).result, "auto-pass", `${passed.stdout} ${passed.stderr}`);
    const questions = repo.unit().questions;
    assert.equal(questions.length, 1, "one round is one question");
    assert.deepEqual(questions[0].findings, [SERIOUS, MESSY, STYLE].map(gistOf));
    assert.equal(questions[0].answer, "Rework them in this unit");
    const [built] = repo.rework().T1a.entries;
    assert.deepEqual([built.task, built.kind, built.agents, built.findings.map(({ class: c }) => c), built.sent.length], ["Task 1: the cleanup", "build", 4, ["serious", "messy", "style"], 3]);
    const schema = JSON.parse(readFileSync(join(ROOT, "contracts", "schemas", "unit.schema.json"), "utf8"));
    assert.deepEqual(violations(schema, repo.unit()), [], "the record validates against the unit schema");
  });

  test("a rework round: what is past its class limit is accepted with a note while the rest goes on", () => {
    const repo = makeRepo({ unit: { openedFromReview: true }, ledger: { task: "Rework 1 in T1a: x" }, rework: { T1a: { entries: [entry("build", [SERIOUS, { ...SERIOUS, title: "totals skip the header", where: "src/head.py:1" }, STYLE], { agents: 40 })] } } });
    reviewed(repo, [SERIOUS, STYLE]);

    assert.equal(pbJson(runPb(repo, ["gate", "eval"]).stdout).result, "auto-pass");
    const unit = repo.unit();
    assert.deepEqual(unit.questions.map(({ findings }) => findings), [[gistOf(SERIOUS)]], "only the serious one gets another round");
    assert.match(unit.acceptedFindings.at(-1).note, /past the rework limit for its class \(style\)/);
    assert.equal(repo.rework().T1a.entries.at(-1).kind, "rework");
  });
});

describe("at a limit, what is left becomes one follow-up unit in the plan", () => {
  const atCeiling = () => ({ T1a: { entries: [entry("build", [SERIOUS, MESSY], { agents: 100, task: "Task 1: the cleanup" }), ...[1, 2, 3, 4].map((k) => entry("rework", [SERIOUS, MESSY], { agents: 1, task: `Rework ${k} in T1a: x` }))] } });

  test("serious findings left: the follow-up goes right after the unit, before its dependants, and the draft's notes name it", () => {
    const repo = makeRepo({ unit: { openedFromReview: true }, ledger: { task: "Rework 5 in T1a: x" }, rework: atCeiling() });
    reviewed(repo, [SERIOUS]);

    const passed = runPb(repo, ["gate", "eval"]);

    assert.equal(pbJson(passed.stdout).result, "auto-pass", `${passed.stdout} ${passed.stderr}`);
    const units = parsePlan(repo.plan());
    assert.deepEqual(units.problems, [], repo.plan());
    assert.deepEqual(units.units.map(({ unit, dependsOn }) => [unit, dependsOn]), [["T1a", null], ["T1a follow-up", "T1a"], ["T1b", "T1a"]]);
    assert.match(units.units[1].tasks[0].body, /- serious: totals drop the last row \(src\/totals\.py:12\)/);
    const unit = repo.unit();
    assert.deepEqual(unit.questions.map(({ kind }) => kind), ["note"], "nothing a rework could settle");
    assert.match(unit.questions[0].note, /^Left at the rework limit \(5 rework rounds, the most a unit gets\): 1 finding go to the follow-up T1a follow-up, right after this unit/);
    assert.deepEqual(repo.rework()["T1a follow-up"], { of: "T1a" });
    assert.equal(repo.rework().T1a.followUp, "T1a follow-up");
  });

  test("only messy or style left: the follow-up goes at the end of the plan", () => {
    const repo = makeRepo({ unit: { openedFromReview: true }, ledger: { task: "Rework 5 in T1a: x" }, rework: atCeiling() });
    reviewed(repo, [MESSY]);

    assert.equal(pbJson(runPb(repo, ["gate", "eval"]).stdout).result, "auto-pass");
    const { units, problems } = parsePlan(repo.plan());
    assert.deepEqual(problems, []);
    assert.deepEqual(units.map(({ unit }) => unit), ["T1a", "T1b", "T1a follow-up"]);
  });

  // Live (Gap 15): a follow-up was queued for "Ledger schema drops routeBack" though routeBack was gone at the unit's head.
  test("a finding whose declared symbol is gone at the unit's head opens no follow-up, and a note says why", () => {
    const repo = makeRepo({ unit: { openedFromReview: true }, ledger: { task: "Rework 5 in T1a: x" }, rework: atCeiling() });
    reviewed(repo, [{ ...MESSY, title: "the ledger schema drops routeBack the code still writes", symbols: ["routeBack"] }]);

    assert.equal(pbJson(runPb(repo, ["gate", "eval"]).stdout).result, "auto-pass");
    assert.deepEqual(parsePlan(repo.plan()).units.map(({ unit }) => unit), ["T1a", "T1b"], "no follow-up unit");
    assert.equal(repo.rework().T1a.followUp, undefined);
    const notes = repo.unit().questions.filter(({ kind }) => kind === "note").map(({ note }) => note);
    assert.equal(notes.length, 1, JSON.stringify(notes));
    assert.match(notes[0], /no longer stands at the unit's head \(routeBack is gone\)/);
  });

  // Live: a follow-up carried three findings on a test file the unit had deleted in a later commit, each "could not tell".
  test("findings on a file a later commit deleted open no follow-up, and a note says why", () => {
    const repo = makeRepo({ unit: { openedFromReview: true }, ledger: { task: "Rework 5 in T1a: x" }, rework: atCeiling() });
    mkdirSync(join(repo.dir, "tests"));
    writeFileSync(join(repo.dir, "tests", "test_orders.py"), "def test_total():\n    pass\n");
    git(repo.dir, "add", "tests");
    git(repo.dir, "commit", "-q", "-m", "orders test");
    git(repo.dir, "rm", "-q", "tests/test_orders.py");
    git(repo.dir, "commit", "-q", "-m", "drop orders test");
    const onOrders = (title, line) => ({ ...MESSY, title, where: `tests/test_orders.py:${line}` });
    reviewed(repo, [onOrders("the orders test repeats its setup", 1), onOrders("the orders test names its case oddly", 9)]);

    assert.equal(pbJson(runPb(repo, ["gate", "eval"]).stdout).result, "auto-pass");
    assert.deepEqual(parsePlan(repo.plan()).units.map(({ unit }) => unit), ["T1a", "T1b"], "no follow-up unit");
    const notes = repo.unit().questions.filter(({ kind }) => kind === "note").map(({ note }) => note);
    assert.equal(notes.length, 2, JSON.stringify(notes));
    assert.ok(notes.every((note) => /no longer stands at the unit's head \(tests\/test_orders\.py is gone\)/.test(note)), JSON.stringify(notes));
  });

  test("a finding whose symbol is still there opens the follow-up; one pb could not judge opens it and says so", () => {
    const repo = makeRepo({ unit: { openedFromReview: true }, ledger: { task: "Rework 5 in T1a: x" }, rework: atCeiling() });
    writeFileSync(join(repo.dir, "parse.py"), "def parseDate():\n    pass\n");
    git(repo.dir, "add", "parse.py");
    git(repo.dir, "commit", "-q", "-m", "parse");
    reviewed(repo, [{ ...MESSY, title: "parseDate repeats the date block", symbols: ["parseDate"] }, STYLE]);

    assert.equal(pbJson(runPb(repo, ["gate", "eval"]).stdout).result, "auto-pass");
    const followUp = parsePlan(repo.plan()).units.find(({ unit }) => unit === "T1a follow-up");
    assert.ok(followUp, repo.plan());
    assert.match(followUp.tasks[0].body, /- messy: parseDate repeats the date block \(src\/parse\.py:30\)\n/);
    assert.match(followUp.tasks[0].body, /- style: a helper name reads oddly \(src\/util\.py:4\) \(pb could not tell whether it still stands: it names no symbol to look for\)/);
  });
});

describe("a follow-up goes on under the unit's ledger", () => {
  const SERIOUS_2 = { ...SERIOUS, title: "the export loses the header", where: "src/export.py:3" };
  const SERIOUS_3 = { ...SERIOUS, title: "dates parse as local time", where: "src/dates.py:8" };
  const followed = () => ({ T1a: { entries: [entry("build", [SERIOUS, SERIOUS_2, SERIOUS_3], { agents: 100, task: "Task 1: the cleanup" }), entry("rework", [SERIOUS, SERIOUS_2], { agents: 1, task: "Rework 1 in T1a: x" })], followUp: "T1a follow-up", carried: [SERIOUS, SERIOUS_2].map(findingPrint) }, "T1a follow-up": { of: "T1a" } });
  const asFollowUp = { unit: { unit: "T1a follow-up" }, ledger: { task: "Follow-up of T1a: 2 findings left at the rework limit" } };

  test("what its review finds outside what it carries is a note, never a rework", () => {
    const repo = makeRepo({ ...asFollowUp, rework: followed() });
    reviewed(repo, [SERIOUS, STYLE]);

    assert.equal(pbJson(runPb(repo, ["gate", "eval"]).stdout).result, "auto-pass");
    const unit = repo.unit();
    assert.deepEqual(unit.questions.filter(({ kind }) => kind !== "note").map(({ findings }) => findings), [[gistOf(SERIOUS)]]);
    assert.match(unit.questions.find(({ kind }) => kind === "note").note, /^Noticed by the follow-up outside its scope, not reworked: a helper name reads oddly/);
    const { entries } = repo.rework().T1a;
    assert.equal(entries.at(-1).kind, "follow-up", "its round adds to the unit's ledger");
    assert.equal(repo.rework()["T1a follow-up"].entries, undefined);
  });

  // Its safety net's fixer was given only what is in scope (lens-attack.mjs), so a kept fix answered nothing outside it.
  test("what its review finds outside its scope is a note even when the round's fix was kept", () => {
    const repo = makeRepo({ ...asFollowUp, rework: followed() });
    reviewed(repo, [SERIOUS, STYLE]);
    const artifacts = join(repo.taskDir, "artifacts");
    writeNet(artifacts, netKey("fix", "g1", 2), { notes: "", commit_subject: "fix: totals", approach: "", no_change_reason: "", files_changed: ["src/totals.py"] });
    writeNet(artifacts, netKey("course-checker", "g1", 2), { finding_id: "code-1", verdict: "better", mistake: "none", what_went_wrong: "" });

    assert.equal(pbJson(runPb(repo, ["gate", "eval"]).stdout).result, "auto-pass");
    const notes = repo.unit().questions.filter(({ kind }) => kind === "note").map(({ note }) => note);
    assert.equal(notes.length, 1, JSON.stringify(repo.unit().questions));
    assert.match(notes[0], /^Noticed by the follow-up outside its scope, not reworked: a helper name reads oddly/);
  });

  test("at its limit what is left goes to the human's review as doubts, and no second follow-up opens", () => {
    const repo = makeRepo({ ...asFollowUp, rework: followed() });
    reviewed(repo, [SERIOUS, SERIOUS_2]);

    assert.equal(pbJson(runPb(repo, ["gate", "eval"]).stdout).result, "auto-pass");
    const notes = repo.unit().questions.map(({ kind, note }) => [kind, note]);
    assert.deepEqual(notes.map(([kind]) => kind), ["note", "note"]);
    assert.match(notes[0][1], /^Left at the rework limit \(the last round did not clearly improve/);
    assert.equal(parsePlan(repo.plan()).units.length, 2, "no unit was added");
  });
});

describe("a rework settled past the ceiling", () => {
  const fourRounds = { T1a: { entries: [entry("build", [SERIOUS], { agents: 100 }), ...[1, 2, 3, 4].map((k) => entry("rework", [SERIOUS], { task: `Rework ${k} in T1a: x` }))] } };
  const asked = { gate: TASK_END, task: "Rework 4 in T1a: x", step: "the final review", ambiguity: "Rework 4 left a problem. Should they be reworked?", answer: "Rework them in this unit", answeredBy: "pb", answeredAt: ENDED };

  test("the fifth round is added to the plan", () => {
    const repo = makeRepo({ unit: { questions: [asked] }, ledger: null, rework: fourRounds });
    assert.equal(settleQuestionInUnit(repo.dir, 1, "rework").settled, "rework");
    assert.match(repo.plan(), /- \[ \] \*\*Rework 5 in T1a: Rework 4 left a problem/, "numbered past the four the ledger knows of");
  });

  const fifthPending = { gate: TASK_END, task: "x", settled: "rework", rework: "Rework 5 in T1a: y", answer: "Rework them", answeredBy: "pb" };

  test("pb's own rework past five rounds is a doubt with a line saying the ceiling was hit", () => {
    const repo = makeRepo({ unit: { questions: [asked, fifthPending] }, ledger: null, rework: fourRounds });

    const settled = settleQuestionInUnit(repo.dir, 1, "rework");

    assert.deepEqual(settled, { settled: "keep", ceiling: true });
    assert.doesNotMatch(repo.plan(), /- \[ \] \*\*Rework \d+ in T1a/, "no task was added");
    const unit = repo.unit();
    assert.equal(unit.questions[0].settled, "keep");
    assert.match(unit.questions.at(-1).note, /reached the ceiling of 5 rework rounds, so it is a doubt for your review instead: Rework 4 left a problem/);
  });

  // Live: pb plan next named `pb question settle 28 --rework` for a recommended rework asked in the publish run, and running
  // it printed {"settled":"keep"}: no task, and the unit went on to G:publish. The line pb names is the line that works.
  test("a recommended rework asked in the publish run settles as a rework task, never as keep", () => {
    const recommended = { gate: "session", task: "Publish the pull request for PR: T1a", step: "the session", ambiguity: "The orders tests repeat the widget tests. Recommended: delete tests/test_orders_copy.py and move its import", options: ["Do as recommended", "Leave it as it is"], act: { answer: "Do as recommended", does: "rework" }, keep: "Leave it as it is", answer: "Do as recommended: delete tests/test_orders_copy.py and move its import", answeredBy: "pb" };
    const repo = makeRepo({ unit: { questions: [recommended] }, ledger: null });

    const settled = pbJson(runPb(repo, ["question", "settle", "1", "--rework"]).stdout);

    assert.equal(settled.settled, "rework", JSON.stringify(settled));
    assert.match(repo.plan(), /- \[ \] \*\*Rework 1 in T1a: The orders tests repeat the widget tests/);
  });

  // The line pb names is the line that works: past the ceiling, settle keeps pb's own rework, so plan next names the keep.
  test("past the ceiling, plan next names the settle line settle honours for pb's own recommended rework", () => {
    const recommended = { gate: TASK_END, task: "Rework 4 in T1a: x", step: "the final review", ambiguity: "The orders tests repeat the widget tests", options: ["Do as recommended", "Leave it as it is"], act: { answer: "Do as recommended", does: "rework" }, keep: "Leave it as it is", answer: "Do as recommended", answeredBy: "pb" };
    const repo = makeRepo({ unit: { questions: [recommended, fifthPending] }, ledger: null, rework: fourRounds });

    const out = runPb(repo, ["plan", "next", "docs/plan.md"]);
    const named = /pb question settle 1 --(\w+)/.exec(out.stdout + out.stderr)?.[0];

    assert.equal(named, "pb question settle 1 --keep", out.stdout + out.stderr);
    assert.equal(pbJson(runPb(repo, ["question", "settle", "1", "--keep"]).stdout).settled, "keep");
  });

  // The ceiling bounds pb's own repeated attempts, never work the human ordered nor a behaviour change a review declared.
  for (const [who, over] of [["the human's own rework", { answeredBy: undefined, answer: "Rework it" }], ["a declared behaviour change pb answered", { changes: "behaviour" }]]) {
    test(`${who} past five rounds is built`, () => {
      const repo = makeRepo({ unit: { questions: [{ ...asked, ...over }, fifthPending] }, ledger: null, rework: fourRounds });

      assert.equal(settleQuestionInUnit(repo.dir, 1, "rework").settled, "rework");
      assert.match(repo.plan(), /- \[ \] \*\*Rework 6 in T1a: Rework 4 left a problem/);
      assert.equal(repo.unit().questions.some(({ kind }) => kind === "note"), false, "no ceiling note");
    });
  }
});

describe("pb run open", () => {
  const writeTask = (repo) => writeFileSync(join(repo.dir, ".pairingbuddy", "task.json"), JSON.stringify({ description: "Rework 6: the warning names the record path" }));
  const leftFindings = { tasks: [done("Rework 5 in T1a: x", { fromReview: true })], questions: [{ kind: "note", gate: TASK_END, task: "Rework 5 in T1a: x", note: "Left at the rework limit" }] };

  test("refuses a rework round past the ceiling, naming the publish run", () => {
    const rework = { "fix/cleanup": { entries: [entry("build", [SERIOUS], { agents: 100 }), ...[1, 2, 3, 4, 5].map((k) => entry("rework", [SERIOUS], { task: `Rework ${k}` }))] } };
    const repo = makeRepo({ unit: { unit: null, plan: null, ...leftFindings }, ledger: null, rework });
    writeTask(repo);

    const refused = runPb(repo, ["run", "open", "--kind", "code"]);

    assert.equal(refused.code, 1, `${refused.stdout} ${refused.stderr}`);
    assert.match(refused.stderr, /5 is the ceiling/);
    assert.match(refused.stderr, /pb\.mjs run open --kind publish/);
    assert.equal(existsSync(repo.taskDir), false, "no run was opened");
  });

  // Live: pb plan next named a rework of pb's own as round 6, pb run open refused it at the ceiling, and the publish run was
  // refused because the rework and the tasks after it had no record: nothing moved the unit. A cap routes onward (rule 0).
  test("sets a plan's rework of pb's own past the ceiling aside as a doubt for the draft, and opens the plan's next task", () => {
    const rework = { T1a: { entries: [entry("build", [SERIOUS], { agents: 100 }), ...[1, 2, 3, 4, 5].map((k) => entry("rework", [SERIOUS], { task: `Rework ${k}` }))] } };
    const plan = "# Plan\n\n## Tasks\n\n### Tracer 1: T\n\n#### PR: T1a\n\n- [x] **Task 1: the cleanup**\n\n- [ ] **Rework 6 in T1a: the widget label**\n\n- [ ] **Task 3: the orders total**\n";
    const own = { gate: TASK_END, task: "Task 1: the cleanup", step: "the final review", ambiguity: "The widget label is long", answer: "Rework them in this unit", answeredBy: "pb", settled: "rework", rework: "Rework 6 in T1a: the widget label" };
    const repo = makeRepo({ unit: { tasks: [done("Task 1: the cleanup")], questions: [own] }, ledger: null, rework, plan });

    const opened = runPb(repo, ["run", "open", "--kind", "code", "--plan", "docs/plan.md"]);

    assert.equal(opened.code, 0, `${opened.stdout} ${opened.stderr}`);
    assert.equal(readLedger(repo.ledgerPath).plan.title, "Task 3: the orders total");
    assert.match(repo.plan(), /\*\*Rework 6 in T1a: the widget label\*\*\n\s*Skipped by pb: A rework was asked for, but the unit had reached the ceiling of 5 rework rounds/);
    assert.equal(repo.unit().questions[0].settled, "keep");
    assert.match(repo.unit().questions.at(-1).note, /so it is a doubt for your review instead: The widget label is long/);
  });

  test("opens a rework round past the ceiling that does a behaviour change a review declared, marked as one", () => {
    const rework = { "fix/cleanup": { entries: [entry("build", [SERIOUS], { agents: 100 }), ...[1, 2, 3, 4, 5].map((k) => entry("rework", [SERIOUS], { task: `Rework ${k}` }))] } };
    const declared = { gate: TASK_END, task: "Rework 5 in T1a: x", step: "a reviewer", ambiguity: "The warning drops the record path", answer: "Do as recommended", answeredBy: "pb", changes: "behaviour", settled: "rework", rework: "Rework 6: the warning names the record path" };
    const repo = makeRepo({ unit: { unit: null, plan: null, ...leftFindings, questions: [...leftFindings.questions, declared] }, ledger: null, rework });
    writeTask(repo);

    const opened = runPb(repo, ["run", "open", "--kind", "code"]);

    assert.equal(opened.code, 0, `${opened.stdout} ${opened.stderr}`);
    assert.equal(repo.unit().openedFromReview, true);
  });

  test("opens a rework round under the ceiling, marked as one", () => {
    const repo = makeRepo({ unit: { unit: null, plan: null, ...leftFindings }, ledger: null });
    writeTask(repo);

    const opened = runPb(repo, ["run", "open", "--kind", "code"]);

    assert.equal(opened.code, 0, `${opened.stdout} ${opened.stderr}`);
    assert.equal(repo.unit().openedFromReview, true);
  });
});
