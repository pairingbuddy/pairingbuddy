// Scenario: pb asks the human only for real decisions. A taste or scope call only the human can make is theirs (publish
// approval, a plan change, a type ambiguity, a config change that changes behaviour); every place pb used to stop or ask
// on its own limits now has pb fix it or list it as a doubt at G:publish. One table over the reason codes, and a grep:
// no pb message tells the human to run a pb verb pb could run itself. Pure checks on synthetic inputs.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

import { STOP_CODES, DECISION_STOPS } from "../../shared-node/stop-codes.mjs";
import { STOP_ROUTES, RETRY, autoTurnEnd, isSelfFault } from "../../shared-node/auto-route.mjs";
import { STALL_AFTER } from "../../shared-node/limits.mjs";
import { refusalRoute } from "../../shared-node/step-recovery.mjs";
import { mendChoice } from "../../shared-node/check-red.mjs";
import { VERB_CLASSES } from "../../shared-node/verbs.mjs";
import { evidenceRefusals } from "../../shared-node/publish.mjs";
import { readTestConfig } from "../../shared-node/test-run.mjs";
import { isKnownConfig } from "../../shared-node/config-known.mjs";
import * as handoffs from "../../shared-node/handoffs.mjs";
import { finishProblems } from "../../shared-node/stage-run.mjs";
import { loadStages } from "../../shared-node/stages.mjs";
import { shrinkProblems, suiteReach } from "../../shared-node/suite-shrink.mjs";
import { typedRule } from "../../shared-node/typed-answer.mjs";
import { stackFor } from "../../shared-node/stack.mjs";
import { unitStatus } from "../../shared-node/unit-status.mjs";
import { parsePlan } from "../../shared-node/plan.mjs";
import { baseStep } from "../../shared-node/plan-base.mjs";
import { watchGate } from "../../shared-node/watch.mjs";
import { isLongVerb } from "../../shared-node/long-job.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const HEAD = "a".repeat(40);
const task = (over = {}) => ({ title: "Task A", stages: ["code-safety-net"], gateSources: {}, blocking: [], fullSuite: { passed: true, head: HEAD }, ...over });
const facts = (over = {}) => ({
  unit: { branch: "feat/x", tasks: [task()], commits: [HEAD] },
  runStop: null, coordination: null, commits: [HEAD], taskRunOpen: false, changedConfigs: [], approval: "human", voidReason: null, lint: { status: "ok", ok: true, failures: [] },
  safetyNets: ["code-safety-net"], planBoxes: null, planProblem: null, head: HEAD, dirty: [], ...over,
});
const sha = (text) => createHash("sha256").update(text).digest("hex");

// The human's own edit of test-config.json, which the gate lets no session write: recorded, and the run goes on.
function humanEditedConfig() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "real-decisions-")));
  mkdirSync(join(root, ".pairingbuddy", "run"), { recursive: true });
  const before = `${JSON.stringify({ runners: { node: { command: "node", test_directory: "tests", run_args: [] } }, default_runner: "node" })}\n`;
  const after = `${JSON.stringify({ runners: { node: { command: "node", test_directory: "tests", run_args: [], timeout_seconds: 60 } }, default_runner: "node" })}\n`;
  writeFileSync(join(root, ".pairingbuddy", "test-config.json"), after);
  readTestConfig(root, sha(before));
  return isKnownConfig(root, "test-config.json", sha(before), sha(after));
}

// The source of a pb file, for a proof that a check is gone.
const src = (path) => readFileSync(join(ROOT, path), "utf8");
const gone = (path, ...words) => words.every((word) => !src(path).includes(word));

// The scenarios cases a return lists: one with no existing_test, and one that only says the full suite passes.
const OWN_CASE = { scenario_id: "s1", description: "d", test_cases: [{ test_case_id: "t1", description: "a total sums its lines" }] };
const FINAL_CASE = { scenario_id: "s2", description: "d", test_cases: [{ test_case_id: "full-suite-passes", description: "the full suite passes" }] };

// A build stage with no test list, for the finish's own evidence.
function buildFinish() {
  const dir = mkdtempSync(join(tmpdir(), "real-decisions-build-"));
  const ledger = { taskType: "bug_fix", stage: { name: "code-tdd", status: "active", runId: "wf_1", attempt: 1 }, stages: [], tests: {}, checkpoints: [] };
  return finishProblems(loadStages(ROOT), ledger, dir, HEAD).every((problem) => !problem.startsWith("tests:cycle"));
}

// The task's own words or the human's cut excuse a smaller suite; nothing else is read.
function shrinkReadsTaskAndCuts() {
  const config = { runners: { node: { command: "node --test", test_directory: "tests", file_pattern: "*.test.mjs", run_args: [] } }, default_runner: "node" };
  const run = (count) => ({ runner: "node", argv: [], exitCode: 0, timedOut: false, excerpt: `ℹ tests ${count}\nℹ pass ${count}\n` });
  const facts = { baseline: { runs: [run(4)], reach: suiteReach(config, ["tests/a.test.mjs", "tests/old.test.mjs"]) }, runs: [run(2)], reach: suiteReach(config, ["tests/a.test.mjs"]), config };
  return shrinkProblems({ ...facts, task: "the human's answer: remove the stale tests" }).length === 0
    && shrinkProblems({ ...facts, task: "Tidy up.", approvals: { scope: { approved: true, issues: [{ file: "tests/old.test.mjs" }] } } }).length > 0;
}

// [what pb used to stop or ask on, what it does now, the proof]
const OWN_LIMITS = [
  ["check-red: pb's own mend left a check red", "fix: the build is sent back to mend it", () => !STOP_CODES.includes("check-red") && mendChoice({ cause: { known: false } }) === "build"],
  ["pr-label-missing: a draft label the repo lacks", "fix: the draft is written again with the repo's labels", () => !STOP_CODES.includes("pr-label-missing")],
  ["commit-plan-unusable: the config change changed nothing", "fix: a no-change that says why is taken, a silent one refused", () => !STOP_CODES.includes("commit-plan-unusable")],
  ["blocked: a step named its blocker twice", "fix: the step's normal tries", () => ["red", "green", "placeholders", "fix", "docs"].every((step) => refusalRoute({ step, blocked: true, refused: 2, maxTries: STALL_AFTER }) === "refuse")],
  ["config-changed: accept your own config edit", "fix: the human's edit is recorded", humanEditedConfig],
  ["config-approval: Confirm the change? (empty config_globs)", "doubt: the diff goes to G:publish", () => !VERB_CLASSES.human.includes("human approve-config")],
  ["publish: no full suite at HEAD, the human runs pb test --full", "fix: the draft stage runs it, every time", () => evidenceRefusals(facts({ unit: { branch: "feat/x", tasks: [task({ fullSuite: undefined })], commits: [HEAD] } })).every((reason) => !/pb test --full|the human/.test(reason))],
  ["publish: a failing PR lint blocks the auto pass", "doubt: G:publish shows the misses", () => evidenceRefusals(facts({ approval: "auto", lint: { status: "failed", ok: false, failures: [{ rule: "hype" }] } })).every((reason) => !/lint/.test(reason))],
  ["attempt-cap: a pb failure the stage reruns", "fix: rerun while tries make progress", () => STOP_ROUTES["attempt-cap"] !== undefined && isSelfFault({ kind: "stop", code: "step-failed" })],
  ["older tests: the scenarios or the test list name an older test that is none", "fix: taken as a new test; RED's ran-no-test check judges the name", () => gone("cli/pb.mjs", "olderTestsProblem", "assertExistingRows")],
  ["failing coverage: the scenarios leave a handed failing test uncovered", "fix: the build runs the handed tests first, and the full suite judges the rest", () => handoffs.scenariosProblem({ scenarios: [OWN_CASE] }, "new_feature", ["tests/a.test.mjs::t1"]) === null],
  ["final-check cases: a test case says the full suite passes", "fix: pb cuts it itself", () => handoffs.scenariosProblem({ scenarios: [OWN_CASE, FINAL_CASE] }, "new_feature") === null],
  ["handed-on: the scenarios standing are not the ones G:scenarios passed", "fix: the build reads the handed-on record", () => !("handedOnProblem" in handoffs)],
  ["tests:cycle: the finish recounts which tests closed", "fix: the build's end (testsToRebuild) owns it", buildFinish],
  ["rows kept: a re-run's test list dropped or changed a finished row", "fix: the finished test stands on its records, its body put back", () => gone("cli/pb.mjs", "assertRowsKept")],
  ["suite shrink: a regex over the task, the tidy-up list and the cuts", "fix: only the task text and the human's cuts excuse it", shrinkReadsTaskAndCuts],
  ["cut-test text: a cut test still in its file after the remover's tries", "fix: the safety net goes on, and its suite judges the tree", () => gone("workflows-src/stages/code-safety-net.mjs", "STEP_STOPS.stepFailed")],
  ["snapshot: no suite on record right after pb ran it", "fix: the snapshot reads the run pb made", () => gone("workflows-src/stages/code-safety-net.mjs", "suite-stop")],
  ["refactor-step: a refactoring step refused on every try", "doubt: left as is, listed at the task's end", () => gone("workflows-src/stages/code-refactor-apply.mjs", "triesOutRoute('refactor-step')")],
  ["light review: a cycle's review never covered, or its snapshot refused", "fix: the cycle goes unreviewed, and the safety net reviews the task", () => gone("workflows-src/stages/code-tdd.mjs", "triesOutRoute('review')", "throw new StageHalted(STEP_STOPS.stepFailed);\n  const printed")],
  ["refactor scope: tests-red at a refactor's start", "fix: the one red-suite route every stage end takes", () => gone("workflows-src/stages/code-refactor-scope.mjs", "STEP_STOPS.testsRed")],
  ["agent-budget: a stage out of agents counted as a failed try", "fix: a checkpoint, rerun with no try counted", () => src("cli/pb.mjs").includes('current.stop?.code !== "agent-budget"')],
  ["relay-unread: a reply pb could not read, its own stop code", "fix: one pb-own failure kind, step-failed, rerun", () => !STOP_CODES.includes("relay-unread")],
  ["stall: the session ended its turn on its own step, shown as WAITING FOR YOU", "fix: pb's own loop hold; the turn ends and the watcher resumes", () => autoTurnEnd({ run: { running: false, action: "x", owner: null, humanHolds: false }, sessionId: "s", count: 2 * STALL_AFTER }) === "end" && !existsSync(join(ROOT, "shared-node", "stall.mjs"))],
  ["config-changed: the legacy accept-your-config wait", "fix: no reader is left; typed words take the plain redo", () => !existsSync(join(ROOT, "shared-node", "config-wait.mjs")) && typedRule({ gate: "config-changed" }, "x").answer === "redo"],
  ["PR state unknown: a human decides where to stack", "fix: pb reads gh again", () => unitStatus({ unit: { stackedOn: { unit: "A" }, baseSha: "b" }, baseTip: "c", dependencyState: undefined, headContains: () => false }).status === "current" && (() => { try { stackFor({ units: [{ unit: "A", pr: "u" }, { unit: "B", dependsOn: "A" }], unit: "B", prs: {}, stackDepth: 3 }); return false; } catch (e) { return /pb reads it again/.test(e.message) && !/a human decides/.test(e.message); } })()],
  ["tracked plan: every plan verb and publish refuse", "fix: copied once into the plan store", () => gone("cli/pb.mjs", "is tracked by git, and pb writes into it")],
  ["Depends on: a heuristic over the Adds line refuses every plan verb", "fix: the human's plan stands as written", () => parsePlan("# P\n\n## Tasks\n\n### T1: A\n\nAdds: x-mod\n\n- [ ] **Task 1: A**\n\n### T2: B\n\n- [ ] **Task 2: B**\n\n  Use x-mod.\n").problems.length === 0],
  ["plan base update: the human types a line each time the trunk moves", "fix: units open on the base as it is; the trunk comes in at landing", () => baseStep({ codeLeft: 1, onRemote: true, behind: true, ahead: false, landed: false }) === null],
  ["pb-changed: an older pb under watch waits on the human", "fix: the watcher's headless resume is the restart", () => watchGate({ action: "x", pbChanged: true, nothingCanGoOn: true }) === "run"],
  ["gate error: a gate exception silently denies every call", "fix: kept as a pb crash, so the step runs again", () => src("hooks/gate.mjs").includes('verb: "gate"')],
  ["dirty tree: seven verbs refuse the human's own files", "fix: pb's own leftovers are put away, the human's never touched", () => gone("cli/pb.mjs", "assertCleanTree", "assertCleanBut", "so pb unit open would refuse")],
  ["pr-body: a missing body refuses the publish question", "fix: the draft is written again", () => gone("cli/pb.mjs", "no draft to show")],
  ["base reconcile: publish told the session to run pb unit status", "fix: publish reconciles it itself, as a job", () => isLongVerb("publish", []) && gone("cli/pb.mjs", "needs reconciling, which is pb's own step")],
];

for (const [was, now, proof] of OWN_LIMITS) {
  test(`own limit: ${was} is now ${now}`, () => {
    assert.equal(proof(), true);
  });
}

test("every stop pb still writes is a real decision or a failure pb reruns itself", () => {
  for (const code of STOP_CODES) assert.ok(DECISION_STOPS.includes(code) || STOP_ROUTES[code] === RETRY || ["gate-off", "pb-changed", "human-stopped", "no-selector-template", "attempt-cap"].includes(code), code);
  assert.deepEqual([...DECISION_STOPS].sort(), ["blocked", "human-stopped", "tests-not-built", "tests-red"], "the decisions left: a rejected push, the human's stop, and a build or suite whose tries stalled");
});

// ---------- grep: pb runs its own commands ----------

const scanned = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  if (statSync(path).isDirectory()) return ["node_modules", "fixtures", "testing", "assets"].includes(name) ? [] : scanned(path);
  return /\.(mjs|js|ts|tsx|md)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
});
const FILES = ["cli", "shared-node", "hooks", "workflows-src", "skills", "commands"].flatMap((dir) => scanned(join(ROOT, dir)));
// A pb verb that is not the human's own (pb human ...), told to the human to type or run.
const HUMAN_RUNS_PB = /\b(?:ask|tell)s? the human to (?:type|run)\b[^.\n]{0,60}\bpb (?!human\b)|\bthe human (?:types|runs|re-runs) (?:\S+ ){0,2}pb (?!human\b)|\bhuman'?s (?:own )?pb (?!human\b)[a-z]/i;
// The human's typed line is built only for the human's own verbs.
const TYPED_PB_VERB = /\btypedCommand\([^,]+,\s*(["`])(?!human |\1)/;

test("grep: no pb message tells the human to run a pb verb pb could run itself", () => {
  const found = FILES.flatMap((path) => readFileSync(path, "utf8").split("\n").map((line, i) => ({ line, at: `${relative(ROOT, path)}:${i + 1}` })))
    .filter(({ line }) => HUMAN_RUNS_PB.test(line) || TYPED_PB_VERB.test(line))
    .map(({ line, at }) => `${at}: ${line.trim().slice(0, 140)}`);
  assert.deepEqual(found, []);
});

test("the grep finds the phrasings it guards", () => {
  assert.ok(HUMAN_RUNS_PB.test("Nothing was touched: ask the human to type pb test --full"));
  assert.ok(HUMAN_RUNS_PB.test("then the human runs pb test --full in this publish run"));
  assert.ok(!HUMAN_RUNS_PB.test("the human types pb human accept"));
  assert.ok(TYPED_PB_VERB.test('typedCommand(root, "test --full")'));
  assert.ok(!TYPED_PB_VERB.test('typedCommand(root, `human ${verb}`)'));
});
