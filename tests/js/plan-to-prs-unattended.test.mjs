// Scenario: plan to PRs unattended (ARCHITECTURE.md, "Plan to PRs unattended: the human comes in at the end"). During a run
// pb never waits on the human: every decision it would ask is decided by pb and recorded, every config change it derives
// is applied at once, and its caps bound the work without ever being the thing that stops a plan. The human comes in at
// the end: the end review lists each decision and each config change, and the final approval posts the pull requests.
import "./isolated-tmpdir.mjs";
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { writeLedger } from "../../shared-node/ledger.mjs";
import { DEFAULTS, loadGitConfig } from "../../shared-node/gitconf.mjs";
import { partParentDoubt, stackFor } from "../../shared-node/stack.mjs";
import { parkingStep } from "../../shared-node/parking.mjs";
import { baseStep } from "../../shared-node/plan-base.mjs";
import { selectorAdvice } from "../../shared-node/test-run.mjs";
import { buildKey } from "../../shared-node/keys.mjs";
import { endReviewFacts, gateQuestion, PUBLISH_GATE } from "../../shared-node/gates.mjs";
import { forYou } from "../../shared-node/needs-you.mjs";
import { openQuestions, pbAnswer, GO_ON_ANSWER, addQuestions } from "../../shared-node/questions.mjs";
import { failedCheckDoubts } from "../../shared-node/final-check-results.mjs";
import { doorItems } from "../../shared-node/human-door.mjs";
import { readQueue } from "../../shared-node/unit-files.mjs";
import { sha256 } from "./tap-fixture.mjs";
import { pbJson } from "./pb-json.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const CONFIG = { runners: { api: { name: "api", command: "node --test", test_directory: "tests", file_pattern: "*.test.mjs", run_args: [], selector_template: ["--test-name-pattern={test_function}", "{test_file}"] } }, default_runner: "api" };
const CONFIG_TEXT = `${JSON.stringify(CONFIG, null, 2)}\n`;
const TASK = "Task 4: Totals";
const WEB_RUNNER = { name: "web", command: "npx --prefix web vitest run", test_directory: "web", file_pattern: "*.test.ts", run_args: [], selector_template: ["-t", "{test_function}", "{test_file}"] };

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const STAGES = [{ name: "code-scenarios", status: "done", attempt: 1 }, { name: "code-tdd", status: "done", attempt: 1 }, { name: "code-safety-net", status: "done", attempt: 1 }];

// A unit open under auto, its task's review done, at G:task-end.
function makeRepo() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "unattended-")));
  tempDirs.push(dir);
  execFileSync("git", ["init", "-q"], { cwd: dir });
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), CONFIG_TEXT);
  writeFileSync(join(dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "T4", tasks: [], commits: [] }));
  writeLedger(join(taskDir, "ledger.json"), {
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType: "bug_fix",
    owner: { sessionId: null, lastSeen: null }, task: TASK, plan: { path: "", title: "" }, configHash: sha256(CONFIG_TEXT),
    policy: { mode: "auto", source: "permission_mode" },
    stage: { name: "code-safety-net", status: "done", runId: "wf_1", attempt: 1, startedAt: null },
    stages: STAGES, gates: { "G:scenarios": { source: "auto" } }, tests: {}, commits: [], retries: {}, spend: { agents: 0, tokens: 0 },
    stop: null, needsHuman: null,
  });
  return { dir, taskDir, unit: () => JSON.parse(readFileSync(join(dir, ".pairingbuddy", "run", "unit.json"), "utf8")) };
}

function pb(repo, ...args) {
  const { PAIRINGBUDDY_GATE_POLICY: _inherited, ...env } = process.env;
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: repo.dir, env: { ...env, CLAUDE_PLUGIN_ROOT: ROOT, PAIRINGBUDDY_SOLO: "", CLAUDE_CODE_ENTRYPOINT: "" }, encoding: "utf8" });
  assert.equal(result.status, 0, `pb ${args.join(" ")} exits 0: ${result.stdout} ${result.stderr}`);
  return pbJson(result.stdout);
}

// The task's review left a finding only a person could decide: the old pb asked "rework or leave it?" mid-run.
const reworkQuestion = (repo) => writeFileSync(join(repo.taskDir, "report.json"), JSON.stringify({ survivors: [{ id: "code-1", class: "decide", title: "Totals round half up", where: "totals.mjs:1" }], gaps: [], uncovered: [], unrefuted: [] }));

// A chain of units, each depending on the one before, all parked at G:publish for the final approval.
function parkedChain(length) {
  const units = Array.from({ length }, (_, i) => ({ unit: `U${i}`, pr: null, dependsOn: i === 0 ? null : `U${i - 1}` }));
  const parked = Object.fromEntries(units.slice(0, -1).map(({ unit }) => [unit, { branch: `pb/${unit.toLowerCase()}`, kind: "publish" }]));
  return { units, parked };
}

describe("plan to PRs unattended", () => {
  test("a run whose task needs a missing runner, stacks deeper than 3 and raises a rework question runs to the end with zero human answers, and the end review lists each decision and config change", () => {
    const repo = makeRepo();

    // The missing runner: pb applies it at once (the stage does the same through the same change, no-runner-no-build).
    const runner = pb(repo, "config", "propose", "test-config.json", "runners.web", JSON.stringify(WEB_RUNNER), "--reason", "no runner took web/src/panel.test.ts");
    // The rework question the review raised, and one the session had, with its recommendation.
    reworkQuestion(repo);
    const gate = pb(repo, "gate", "eval");
    const asked = pb(repo, "question", "add", "--recommend", "Round half to even, as the ledger does", "--text", "Which", "rounding", "do", "totals", "use?");
    // A plan deeper than 3 units: under the default cap the deepest one still stacks, waiting on nobody.
    const { units, parked } = parkedChain(8);
    const stacked = stackFor({ units, unit: "U7", prs: {}, parked, stackDepth: loadGitConfig(repo.dir).pr.stack_depth });

    assert.equal(runner.proposal.status, "applied");
    assert.equal(JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"), "utf8")).runners.web.test_directory, "web");
    assert.equal(gate.result, "auto-pass", `G:task-end passes: ${JSON.stringify(gate)}`);
    assert.equal(stacked.stackOn?.depth, 7, `the eighth unit stacks: ${JSON.stringify(stacked)}`);
    assert.equal(stacked.stop, undefined);
    assert.equal(stacked.overCap, undefined, "the cap is not even reached");
    const unit = repo.unit();
    assert.equal(openQuestions(unit).count, 0, "nothing waits on the human");
    assert.ok(unit.questions.every(({ answeredBy }) => answeredBy === "pb"), JSON.stringify(unit.questions));
    assert.equal(forYou({ questions: unit.questions }).need, 0, "FOR YOU has nothing for the human mid-run");
    assert.match(readFileSync(join(repo.taskDir, "ledger.json"), "utf8"), /pb decided under auto: Which rounding do totals use\?/, "the decision is written into the task");
    assert.equal(asked.answer, "Do as recommended: Round half to even, as the ledger does");

    const facts = endReviewFacts(repo.dir);
    const review = gateQuestion(PUBLISH_GATE, { reason: "pb decided 3 things for you while the run went on", facts }).question;

    assert.match(review, /Answered by pb[^\n]*Totals round half up[^\n]*Rework them in this unit/, review);
    assert.match(review, /Answered by pb[^\n]*Which rounding do totals use\?[^\n]*Do as recommended: Round half to even/, review);
    assert.match(review, /Changed by pb: test-config\.json › runners\.web: nothing → npx --prefix web vitest run, in web, files \*\.test\.ts/, review);
    const door = doorItems({ unit: readQueue(repo.dir) }).map(({ kind, choices }) => `${kind}: ${choices.map(({ label }) => label).join("/")}`);
    assert.deepEqual(door, ["config: Keep it/Reverse it"], "the end review offers the change to keep or reverse");
  });
});

// Principles 4 and 5: every place pb used to stop mid-plan, in auto mode, is decided by pb and recorded, or set aside as a
// doubt while the plan goes on; outside auto mode the same place may ask (Claude Code asks the human anyway). The CLI-level
// cases are in their own files: a test whose rebuilds stalled is cut by pb (red-right-reason), a missing selector is
// written by pb (stop-code-cli), a dependant opens on a part-green unit's last green commit (park-unit), and pb creates the
// plan's base itself (plan-base-cli).
describe("each place pb used to stop mid-plan: auto mode decides, outside auto mode it may ask", () => {
  // The repo at G:type with a classifier that is unsure and asks a question, under the given recorded policy.
  function atTypeGate(mode) {
    const repo = makeRepo();
    const ledgerPath = join(repo.taskDir, "ledger.json");
    const ledger = JSON.parse(readFileSync(ledgerPath, "utf8"));
    writeLedger(ledgerPath, { ...ledger, taskType: "config_change", policy: { mode, source: "permission_mode" }, stage: { name: "intake", status: "done", runId: "wf_1", attempt: 1, startedAt: null }, stages: [{ name: "intake", status: "done" }], gates: {} });
    const key = buildKey({ stage: "intake", role: "classify-task", item: null, round: 1, attempt: 1 });
    writeFileSync(join(repo.taskDir, "artifacts", `${key}.json`), JSON.stringify({ pb_key: key, ambiguity: "Is this a config change or a new feature?", task_type: "config_change", confidence: "unsure", rationale: "synthetic" }));
    return repo;
  }

  const ROWS = {
    "G:type is unsure and asks a question": (mode) => pb(atTypeGate(mode), "gate", "eval").result !== "auto-pass",
    "a unit that cannot get fully green has a dependant": () => parkingStep({ active: null, entries: [{ id: "001-a", unit: "A", kind: "decision", waiting: true, approved: false, needsWork: false, parent: null }], planNext: { unit: "B", chain: ["A"] } }).do !== "plan-next",
    "the trunk moved under the plan's base between units": () => baseStep({ codeLeft: 1, onRemote: true, behind: true, ahead: false, landed: false }) !== null,
    "a runner has no selector, and its command is one pb knows": () => selectorAdvice({ runners: { api: { ...CONFIG.runners.api, selector_template: undefined } } }) !== null,
    "a dependant is built on a part-green unit's last green commit": () => openQuestions(addQuestions({ unit: "B" }, { gate: "G:next-unit", task: TASK, doubts: [partParentDoubt({ unit: "A", branch: "pb/a", local: true, depth: 1, at: "a".repeat(40) })] })).count > 0,
  };

  for (const [row, asks] of Object.entries(ROWS)) {
    test(`${row}: auto mode goes on with no human answer`, () => {
      assert.equal(asks("auto"), false);
    });
  }

  test("outside auto mode an unsure type still asks", () => {
    assert.equal(ROWS["G:type is unsure and asks a question"]("default"), true);
  });
});

// Each kind of decision pb would have asked is decided by pb with the recommended option, or goes on as the task says.
describe("pb decides every kind of question with the recommended option", () => {
  const CASES = [
    { kind: "a review finding (rework or leave)", doubt: { ambiguity: "A finding survived. Should it be reworked?", options: ["Rework them in this unit", "Leave them as they are"], act: { answer: "Rework them in this unit", does: "rework" } }, answer: "Rework them in this unit", settled: undefined },
    { kind: "a failed final check (no code change declared, so kept)", doubt: failedCheckDoubts([{ task: TASK, description: "The orders stack starts", result: "fail", note: "port held (exit 1)" }])[0], answer: "Publish as it is", settled: "keep" },
    { kind: "a doubt pb answers itself (loss of work)", doubt: { ambiguity: "It can lose your work.", options: ["Rework them in this unit", "Leave them as they are"], act: { answer: "Rework them in this unit", does: "rework" }, autoAnswer: "Rework them in this unit" }, answer: "Rework them in this unit", settled: undefined },
    { kind: "a session doubt with a recommendation", doubt: { ambiguity: "Rename it?", options: ["Do as recommended", "Leave it as it is"], act: { answer: "Do as recommended", does: "rework" }, autoAnswer: "Do as recommended: keep an alias" }, answer: "Do as recommended: keep an alias", settled: undefined },
    { kind: "a doubt with no options (ship it unreviewed there?)", doubt: { ambiguity: "The review did not read a.mjs. Ship it unreviewed there?" }, answer: GO_ON_ANSWER, settled: "keep" },
  ];
  for (const { kind, doubt, answer, settled } of CASES) {
    test(kind, () => {
      const unit = addQuestions({ unit: "T1" }, { gate: "G:task-end", task: TASK, doubts: [{ step: "a reviewer", ...doubt }] }, { at: "2026-12-22T00:00:00.000Z" });

      const [question] = unit.questions;
      assert.equal(question.answer, answer);
      assert.equal(pbAnswer(doubt), answer);
      assert.equal(question.answeredBy, "pb");
      assert.equal(question.settled, settled, "a rework is settled at the next task boundary; anything else is kept at once");
      assert.equal(openQuestions(unit).count, 0);
    });
  }
});

// The caps bound the work, never the plan: a night's plan stacks and opens units far past the old caps of 3.
describe("no low cap stops a night's plan", () => {
  test("the stack depth default is 100", () => {
    assert.equal(DEFAULTS.pr.stack_depth, 100);
  });

  test("no cap on unfinished units exists: git-config.json has no unfinished_units", () => {
    assert.equal(Object.hasOwn(DEFAULTS, "unfinished_units"), false);
  });

  test("a chain of 50 units parked for the final approval stacks the next one under the default cap", () => {
    const { units, parked } = parkedChain(51);

    const stacked = stackFor({ units, unit: "U50", prs: {}, parked, stackDepth: DEFAULTS.pr.stack_depth });

    assert.deepEqual([stacked.stackOn?.depth, stacked.stop, stacked.overCap], [50, undefined, undefined]);
  });
});
