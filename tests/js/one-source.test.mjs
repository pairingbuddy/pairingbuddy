// Scenario: one source per fact (ARCHITECTURE.md, the third principle). Each fact pb acts on lives in one place and is read
// through one function. The structural tests grep the code: only that function reads the source. The behaviour tests
// cover the facts that drifted live.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

import { changeMoveReason } from "../../shared-node/approval-carry.mjs";
import { recordConfigChange } from "../../shared-node/config-known.mjs";
import { changedConfigs, deferredAtGate, fileHash } from "../../shared-node/gates.mjs";
import { loadStages } from "../../shared-node/stages.mjs";
import { edgeGapStates, withUntestedGaps } from "../../shared-node/edge-behaviour.mjs";
import { fullRunStanding, suiteAtHead } from "../../shared-node/full-suite.mjs";
import { humanQueue, pbConfigChanges } from "../../shared-node/human-queue.mjs";
import { readLedger } from "../../shared-node/ledger.mjs";
import { questionCounts } from "../../shared-node/needs-you.mjs";
import { taskDone } from "../../shared-node/plan.mjs";
import { healHumanQueue } from "../../shared-node/question-recovery.mjs";
import { abandonRun, closeUnit, endRun, readQueue } from "../../shared-node/unit-files.mjs";
import { QuestionRefused, answerQuestion, settleQuestion } from "../../shared-node/questions.mjs";
import { scenariosKeyOf } from "../../shared-node/standing-scenarios.mjs";
import { failedFinalChecks, finalCheckResults, pendingFinalChecks, unitFinalChecks, withFinalChecks } from "../../shared-node/final-check-results.mjs";
import { stageArgs } from "../../shared-node/stage-args.mjs";
import { judgedShrink, suiteReach } from "../../shared-node/suite-shrink.mjs";
import { selectedPlans, taskTestRows } from "../../shared-node/test-run.mjs";
import { ROOT, runGate } from "./gate-harness.mjs";
import { BUNDLE_PATH, CONFIG, activeStage, makeLedger, stageCall, withPlugin, withRepo } from "./workflow-fixture.mjs";
import { keyInPrompt, runScript } from "./harness.mjs";

const CODE_DIRS = ["cli", "shared-node", "hooks", "mod", "workflows-src"];

// Every source file pb runs, by path relative to the repo, with its text. Tests and generated bundles are left out.
function sources() {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!["node_modules", "testing", "fixtures", "assets"].includes(entry.name)) walk(path);
      } else if (/\.(mjs|ts|tsx)$/.test(entry.name) && !/\.test\./.test(entry.name)) {
        files.push({ path, text: readFileSync(join(ROOT, path), "utf8") });
      }
    }
  };
  CODE_DIRS.forEach(walk);
  return files;
}

const SOURCES = sources();

// The files whose text matches pattern.
const readersOf = (pattern) => SOURCES.filter(({ text }) => pattern.test(text)).map(({ path }) => path).sort();

// ---------- the task text ----------

test("the stage's args: a stage reads its task, attempt and plugin root from pb at its start, never from the session's relay", () => {
  assert.deepEqual(readersOf(/withoutFailing\(ledger\.task\)/), ["shared-node/stage-args.mjs"]);
  assert.deepEqual(readersOf(/\bstageArgs\(/), ["hooks/runner-return.mjs", "shared-node/stage-args.mjs"], "the runner-return hook answers the stage's first call from pb's own records");
  assert.deepEqual(SOURCES.filter(({ path, text }) => path.startsWith("workflows-src/") && /(?<![\w.-])args\??\./.test(text)).map(({ path }) => path), [], "no stage reads what the session relayed");
  assert.deepEqual(readersOf(/Wrong attempt for|Wrong pluginRoot for|Placeholder task for|updatedInput = \{ \.\.\.payload\.tool_input/), [], "the gate neither refuses nor rewrites a stage's args: the stage reads them from pb");
});

const HOOK = join(ROOT, "hooks", "runner-return.mjs");
const runnerHook = (dir, toolInput) =>
  JSON.parse(execFileSync(process.execPath, [HOOK], { cwd: dir, encoding: "utf8", input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "StructuredOutput", agent_type: "pairingbuddy:runner", cwd: dir, session_id: "one-source", tool_input: toolInput }) })).hookSpecificOutput.updatedInput;

// The gate's updatedInput is proven on StructuredOutput only (probe P22), never on a Workflow call: a relay that drifted, or
// none, must not reach what the stage runs on.
test("the stage's args: a stage started with a wrong relayed task, attempt and plugin root runs on the ledger's and pb's", async () => {
  await withRepo({ ledger: { ...makeLedger({ stage: activeStage(CONFIG, 2) }), task: "Task 23: round half up" } }, async (repo) => {
    const seen = {};
    const agent = async (prompt, opts) => {
      if (opts.agentType !== "pairingbuddy:runner") {
        Object.assign(seen, { prompt, key: keyInPrompt(prompt) });
        return { pb_key: keyInPrompt(prompt), files_changed: [] };
      }
      if (keyInPrompt(prompt).split(".")[2] === "args") return runnerHook(repo.dir, { pb_key: keyInPrompt(prompt), cli_exit_code: 0 });
      seen.runner = prompt;
      throw new Error("seen the stage's first pb command");
    };
    const relayed = { attempt: 7, pluginRoot: "/elsewhere", task: { description: "Task 23: an older wording the session kept" } };

    await assert.rejects(runScript(BUNDLE_PATH, { args: relayed, pbArgs: null, agent }), /seen the stage's first pb command/);

    assert.match(seen.key, /\.a2$/, "the attempt the ledger marked");
    assert.match(seen.prompt, /Task 23: round half up/);
    assert.doesNotMatch(seen.prompt, /older wording/);
    assert.ok(seen.runner.includes(`${ROOT}/cli/pb.mjs`) && !seen.runner.includes("/elsewhere"), "pb's own plugin root");
  });
});

test("the stage's args: a stage pb hands none starts nothing", async () => {
  for (const name of readdirSync(join(ROOT, "workflows")).filter((file) => file.endsWith(".js"))) {
    const agent = async (prompt, opts) => {
      if (opts.agentType === "pairingbuddy:runner" && keyInPrompt(prompt).split(".")[2] === "args") return { pb_key: keyInPrompt(prompt), cli_exit_code: -1, cli_output: "" };
      throw new Error("a stage with no args spawned an agent");
    };
    const { result, phases } = await runScript(join(ROOT, "workflows", name), { args: { attempt: 1, pluginRoot: ROOT, task: { description: "relayed" } }, pbArgs: null, agent });

    assert.equal(result.started, false, name);
    assert.deepEqual(phases, [], `${name} starts no phase`);
  }
});

test("the stage's args: with a human present the start still asks", async () => {
  await withPlugin({}, async (plugin) => {
    await withRepo({ ledger: { ...makeLedger(), task: "Task 23: round half up" } }, async (repo) => {
      const result = await runGate({ ...stageCall(repo.dir, CONFIG, {}), permission_mode: "default" }, { pluginRoot: plugin });

      const out = JSON.parse(result.stdout).hookSpecificOutput;
      assert.equal(out.permissionDecision, "ask", result.stdout);
      assert.equal(out.updatedInput, undefined, "the stage reads its args from pb");
    });
  });
});

test("the task text: a run that stored none keeps the session's first task in the ledger", async () => {
  await withPlugin({}, async (plugin) => {
    await withRepo({ ledger: { ...makeLedger(), task: "" } }, async (repo) => {
      await runGate(stageCall(repo.dir, CONFIG, { task: { description: "Fix the rounding" } }), { pluginRoot: plugin });

      assert.equal(readLedger(repo.ledgerPath).task, "Fix the rounding");
    });
  });
});

// ---------- the full suite on HEAD ----------

const textOf = (path) => SOURCES.find((file) => file.path === path).text;

test("suite green on HEAD: only full-suite.mjs holds a recorded suite against HEAD", () => {
  const comparesHead = /(?<!typeof )\b(?:full|suite|record|fullSuite|rebaseSuite|atHead|known)\??\.head\s*(?:===|!==)\s*(?!["'])|(?:===|!==)\s*(?:full|suite|record|known)\??\.head\b|ranOnHead|suiteTrees|recordedSuites/;
  assert.deepEqual(readersOf(comparesHead), ["shared-node/full-suite.mjs"]);
  for (const reader of ["shared-node/publish.mjs", "shared-node/gate-facts.mjs", "shared-node/stage-run.mjs", "shared-node/unit-end.mjs"]) {
    assert.match(textOf(reader), /fullRunStanding|suiteAtHead/, `${reader} reads the suite through full-suite.mjs`);
  }
  assert.doesNotMatch(textOf("workflows-src/stages/code-refactor-scope.mjs"), /\.passed\b/, "the refactor scope reads pb's standing, never a raw passed field");
});

// ---------- the accepted test config ----------

test("accepted config: only config-known.mjs keeps a config change pb knows of, and no pin is moved to copy it", () => {
  assert.deepEqual(readersOf(/configAcceptances|acceptedConfigHash|keptAcceptedConfigHash|acceptConfigInUnit|pinGitConfigInUnit|settleKnownConfig/), ["shared-node/ledger.mjs"], "only the ledger's shape still allows the field an older pb wrote");
  assert.deepEqual(readersOf(/config-known\.json|\bKNOWN_FILE\b/), ["shared-node/config-known.mjs", "shared-node/parked-paths.mjs"]);
});

// Live (#201, #212, #214): a config change accepted in one copy was a change in another, and the run waited on it.
test("accepted config: a change the human made through pb is known to the unit and to publish from the one record", () => {
  const root = mkdtempSync(join(tmpdir(), "one-source-config-"));
  mkdirSync(join(root, ".pairingbuddy", "run"), { recursive: true });
  const path = join(root, ".pairingbuddy", "test-config.json");
  writeFileSync(path, '{"runners":{}}\n');
  const pinned = fileHash(path);
  writeFileSync(path, '{"runners":{},"max_test_seconds":30}\n');
  assert.deepEqual(changedConfigs({ configHash: pinned }, root), ["test-config.json"], "a change no record knows of");

  recordConfigChange(root, { file: "test-config.json", oldHash: pinned, newHash: fileHash(path), how: "applied" });

  assert.deepEqual(changedConfigs({ configHash: pinned }, root), [], "known from the record, with the pin where the unit opened");
});

// ---------- which stage may start ----------

test("which stage may start: nextStart works it out, and both the gate and status read it", () => {
  assert.deepEqual(readersOf(/\bbaseFirstRoute\(/), ["shared-node/next-start.mjs", "shared-node/unit-end.mjs"]);
  assert.match(textOf("shared-node/gate-rules.mjs"), /\bnextStart\(/);
  assert.match(textOf("shared-node/next-action.mjs"), /\bnextStart\(/);
  assert.doesNotMatch(textOf("shared-node/gate-rules.mjs"), /blockingGate\(|triesSpentAt\(/, "the gate composes no order of its own");
});

// ---------- is a task done ----------

test("is a task done: the plan box, read through plan.mjs's taskDone; hand-done is parsed in one place", () => {
  assert.deepEqual(readersOf(/!\s*(?:task|t)\??\.checked\b|\.checked\s*\|\|\s*\w+\.skipped/), ["shared-node/plan.mjs"], "no reader of its own whether a box is done");
  assert.deepEqual(readersOf(/\.handDone\b/), ["shared-node/plan.mjs"]);
  assert.equal(taskDone({ checked: false, skipped: true }), true, "a task the human skipped is done with");
  assert.equal(taskDone({ checked: false }), false);
});

// ---------- behaviour with no test ----------

test("behaviour with no test: one list, tests.edgeGaps, read through edgeGapStates; the coverage and review gaps join it", () => {
  assert.doesNotMatch(textOf("shared-node/gates.mjs"), /coverage gaps? remain|coverage gap"\)|Ship without those tests/, "G:publish asks no gap of its own list");
  assert.match(textOf("cli/pb.mjs"), /withUntestedGaps\(/, "task end folds the coverage and review gaps into the one list");
  const tests = withUntestedGaps({ edgeGaps: [] }, [{ scenario_id: "S1", test_case_id: "S1.2", description: "rounds half up" }, { scenario_id: "S2", description: "keeps the sign" }], { step: "coverage" });
  assert.deepEqual(tests.edgeGaps.map(({ id, text }) => ({ id, text })), [{ id: "S1.2", text: "rounds half up" }, { id: "S2", text: "keeps the sign" }]);
  assert.deepEqual(edgeGapStates({ tests }).map(({ id, built }) => ({ id, built })), [{ id: "S1.2", built: false }, { id: "S2", built: false }]);
  assert.equal(withUntestedGaps(tests, [{ scenario_id: "S2", description: "keeps the sign" }], {}).edgeGaps.length, 2, "a gap joins once");
});

// ---------- the smaller facts ----------

test("a parent PR closed, conflict markers left, the task type: each read in one place", () => {
  assert.deepEqual(readersOf(/closed without merging/), ["shared-node/stack.mjs"], "the closed parent PR");
  assert.doesNotMatch(textOf("cli/pb.mjs"), /conflict markers are left in \$\{/, "publish reads conflictHold, as the publish run's open does");
  assert.deepEqual(readersOf(/GUESSED_TYPES|assertSelectorsFor/), [], "no task type guessed from a branch name: G:type's typed task");
});

// ---------- is a try stalled ----------

test("is pb's publish stalled: the stall rule reads its count; no gate keeps a copy of the cap", () => {
  assert.deepEqual(readersOf(/retriesStop|max: STALL_AFTER|retries are exhausted/), []);
});

// ---------- whose dirty file ----------

test("whose dirty file: pb puts away what its own test runs wrote, and the human's files hold only a branch change", () => {
  assert.deepEqual(readersOf(/tree\??\.written/), ["cli/pb.mjs", "shared-node/leftovers.mjs"], "tree.written is read where pb puts its own files away");
  assert.deepEqual(readersOf(/the tree is dirty,|uncommitted files: |Commit or remove these/), ["shared-node/auto-route.mjs"], "one hold, for a branch change only");
  assert.doesNotMatch(textOf("shared-node/publish.mjs"), /\bdirty\b/, "publish pushes commits: the human's files never refuse it");
});

// ---------- may the session ask ----------

test("may the session ask: one rule, workCanMove, in one place", () => {
  assert.deepEqual(readersOf(/SESSION_ASKS|noHumanAsked|isUnaskedGuidanceQuestion|autoQuestionDenial/), [], "no second or third rule");
  assert.deepEqual(readersOf(/\bworkCanMove\(/), ["hooks/gate.mjs", "hooks/stop.mjs", "shared-node/auto-route.mjs"]);
});

// ---------- the human's queue ----------

test("the human's queue: one store, the unit's questions, read through human-queue.mjs; only the heal step knows the old stores", () => {
  assert.deepEqual(readersOf(/\bopenNotes\b|config-proposals\.json/), ["shared-node/question-recovery.mjs"]);
  assert.deepEqual(readersOf(/proposalsReason|openNotesReason/), [], "G:publish asks over one queue");
  assert.deepEqual(readersOf(/(?:function|const) (?:pbConfigChanges|notesOf)\b/), ["shared-node/human-queue.mjs"]);
  for (const reader of ["shared-node/questions-page.mjs", "shared-node/report.mjs", "shared-node/gates.mjs", "mod/inputs.ts", "mod/pb-questions.ts"]) {
    assert.match(textOf(reader), /human-queue\.mjs/, `${reader} reads the queue through its one reader`);
  }
});

test("the human's queue: an older pb's open note and config proposals come back through the one reader after the heal, and a note cannot be settled", () => {
  const root = mkdtempSync(join(tmpdir(), "one-source-queue-"));
  const run = join(root, ".pairingbuddy", "run");
  mkdirSync(run, { recursive: true });
  const question = { gate: "G:task-end", task: "Task 2", step: "review", ambiguity: "Keep the old name?" };
  const lines = { apply: "!pb human config apply 1", refuse: "!pb human config refuse 1" };
  const queued = { kind: "proposal", n: 2, file: "git-config.json", key: "pr.title_template", old: null, new: "x", reason: "r", status: "refused" };
  writeFileSync(join(run, "unit.json"), JSON.stringify({ branch: "feat/x", baseSha: "b", tasks: [], questions: [question, queued], openNotes: [{ gate: "G:task-end", task: "Rework 2", note: "a stale comment (a.mjs:3)" }] }));
  writeFileSync(join(run, "config-proposals.json"), JSON.stringify({ proposals: [{ n: 1, file: "test-config.json", key: "lint_commands", old: [], new: ["npm run lint"], reason: "run the checks", status: "pending", lines }] }));

  healHumanQueue(root);

  const unit = readQueue(root);
  assert.deepEqual(humanQueue(unit).map(({ kind, number, n }) => ({ kind, number, n })), [{ kind: "question", number: 1, n: undefined }, { kind: "note", number: 2, n: undefined }, { kind: "proposal", number: 3, n: 1 }, { kind: "proposal", number: 4, n: 2 }]);
  assert.equal(humanQueue(unit)[1].note, "a stale comment (a.mjs:3)");
  assert.deepEqual(pbConfigChanges(unit), [], "an older pb's pending proposal was never applied, so the end review has no change of pb's to show");
  assert.deepEqual(questionCounts(unit), { open: 1, settled: 0 }, "the pane, the band and /pb-questions count the question alone");
  const kept = JSON.parse(readFileSync(join(run, "unit.json"), "utf8"));
  assert.equal(Object.hasOwn(kept, "openNotes"), false);
  assert.deepEqual(kept.questions.map(({ kind }) => kind), [undefined, "note"], "the proposals live in the project's store alone");
  assert.equal(existsSync(join(run, "config-proposals.json")), false, "the old store is gone, so nothing reads it again");
  assert.throws(() => answerQuestion(kept, 2, "fix it", "2026-12-22T00:00:00Z"), QuestionRefused);
  assert.throws(() => settleQuestion({ ...kept, questions: kept.questions.map((entry, i) => (i === 1 ? { ...entry, answer: "x" } : entry)) }, 2, "keep"), /note/);
  assert.equal(healHumanQueue(root), null, "a healed queue heals nothing twice");
});

test("the human's queue: config proposals live in one store that every reader reads, and no run's or unit's end removes", () => {
  assert.deepEqual(readersOf(/["'](?:\.pairingbuddy\/run\/)?proposals\.json["']/), ["mod/inputs.ts", "shared-node/project-store.mjs"]);
  const root = mkdtempSync(join(tmpdir(), "one-source-queue-"));
  const run = join(root, ".pairingbuddy", "run");
  mkdirSync(join(run, "task"), { recursive: true });
  writeFileSync(join(run, "proposals.json"), JSON.stringify({ proposals: [{ kind: "proposal", n: 1, file: "git-config.json", key: "pr.title_template", old: null, new: "x", reason: "r", status: "refused" }] }));
  writeFileSync(join(run, "unit.json"), JSON.stringify({ branch: "feat/x", baseSha: "b", tasks: [] }));

  closeUnit(run);
  endRun(run);
  abandonRun(run);

  assert.deepEqual(humanQueue(readQueue(root)).map(({ kind, n, status }) => ({ kind, n, status })), [{ kind: "proposal", n: 1, status: "refused" }]);
  assert.deepEqual(pbConfigChanges(readQueue(root)), [], "a settled proposal stays settled");
});

// ---------- the approval ----------

test("approval: only approval-carry.mjs holds an approval against the unit's change, and nothing against HEAD", () => {
  assert.deepEqual(readersOf(/\.changeId\s*(?:===|!==)|(?:===|!==)\s*\w+\??\.changeId\b/), ["shared-node/approval-carry.mjs"]);
  assert.deepEqual(readersOf(/headMoveReason|headMoveOf|rebuildCommitReason|approvedHead|shown\??\.headSha\s*!==/), [], "no approval is bound to the HEAD commit");
});

test("approval: it stands while the unit's own change is the one approved, whatever HEAD did", () => {
  const was = { headSha: "a".repeat(40), changeId: "c1" };
  assert.equal(changeMoveReason(was, { headSha: "b".repeat(40), changeId: "c1" }), null, "a take-in or pb's rebuild of generated files moves HEAD, not the change");
  assert.match(changeMoveReason(was, { headSha: "b".repeat(40), changeId: "c2" }), /^HEAD moved from aaaaaaa to bbbbbbb: the unit's own change is not the one approved$/);
  assert.match(changeMoveReason({ headSha: "a".repeat(40) }, { headSha: "a".repeat(40), changeId: "c1" }), /binds no change/, "an approval that bound no change binds nothing");
});

test("suite green on HEAD: a suite that ran on HEAD's tree stands, at any commit holding that tree", () => {
  const record = { passed: true, head: "a".repeat(40), tree: "t".repeat(40) };
  assert.equal(fullRunStanding(record, "b".repeat(40), "t".repeat(40)), "green");
  assert.equal(fullRunStanding({ ...record, passed: false }, "b".repeat(40), "u".repeat(40)), "moved", "a red run on other content says nothing of HEAD");
  assert.equal(suiteAtHead([{ ...record, passed: false }, record], "b".repeat(40), "t".repeat(40)), record, "the newest run on HEAD's content decides");
  assert.equal(suiteAtHead([record], "b".repeat(40), "u".repeat(40)), null);
});

// ---------- the scenarios the build stands on ----------

test("scenarios stood on: the scenarios stage's handedOn record, read by scenariosKeyOf alone", () => {
  assert.deepEqual(readersOf(/standingScenariosKey|handedOnRecord/), [], "no second reckoning of the standing scenarios");
  assert.deepEqual(readersOf(/isStandingScenarios|\.handedOn\b/), ["shared-node/standing-scenarios.mjs"]);
});

// Live, a Mend (2026-12-16): the build read the handed-on scenarios, while the cut of dropped cases recomputed them.
test("scenarios stood on: a scenarios return newer than the hand-on does not move what the build stands on", () => {
  const files = ["code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1.json", "code-scenarios.fix.g1.r2.a1.json", "code-scenarios.fix.g2.r3.a1.json"];
  const scenarios = { name: "code-scenarios", status: "done", attempt: 1, handedOn: { key: "code-scenarios.fix.g1.r2.a1" } };
  const ledger = { stage: { name: "code-tdd", status: "active", attempt: 1 }, stages: [scenarios] };

  assert.equal(scenariosKeyOf(files, ledger), "code-scenarios.fix.g1.r2.a1", "the hand-on, not the newest file");
  const rerun = { stage: { name: "code-scenarios", status: "active", attempt: 2 }, stages: [scenarios] };
  assert.equal(scenariosKeyOf([...files, "code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a2.json"], rerun), "code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a2", "a scenarios attempt past the hand-on stands on its own return");
  assert.equal(scenariosKeyOf(files, { stage: { name: "code-scenarios", status: "active", attempt: 1 }, stages: [] }), "code-scenarios.fix.g2.r3.a1", "before any hand-on, the version that stands");
});

// ---------- the task's test rows ----------

const ROWS_CONFIG = { source_directory: ".", runners: { node: { command: "node --test", test_directory: "tests", file_pattern: "*.test.mjs", run_args: [], selector_template: ["--test-name-pattern=^{test_function}$", "{test_file}"] } }, default_runner: "node" };
const rowOf = (id, extra = {}) => ({ test_id: id, test_case_id: id, scenario_id: "s1", runner_id: "node", test_file: "tests/a.test.mjs", test_function: id, ...extra });

// The root of a repo whose task list is tests, at attempt, and whose tree holds files ({ path: text }).
function listDir(tests, attempt = 1, files = {}) {
  const root = mkdtempSync(join(tmpdir(), "one-source-rows-"));
  const dir = join(root, ".pairingbuddy", "run", "task", "artifacts");
  mkdirSync(dir, { recursive: true });
  const key = `code-tdd.create-test-placeholders.-.r1.a${attempt}`;
  writeFileSync(join(dir, `${key}.json`), JSON.stringify({ pb_key: key, tests }));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const buildLedger = (tests = {}, attempt = 1) => ({ stage: { name: "code-tdd", status: "active", attempt }, stages: [], tests });

test("the task's test rows: one reader, taskTestRows, and every rename applied there", () => {
  assert.deepEqual(readersOf(/\btestRows\(/), ["shared-node/test-run.mjs"], "no reader of a tests artifact of its own");
  assert.deepEqual(readersOf(/function newestTestRows/), [], "the newest list is read in test-run.mjs");
});

// Live (T12c2 Task 131): pb test ran this attempt's rows by their old names while the build's list had them renamed.
test("the task's test rows: a renamed test is selected by its new name everywhere, pb test's own run included", () => {
  const dir = listDir([rowOf("t1"), rowOf("t2")]);
  const ledger = buildLedger({ renamed: { t1: [{ test_function: "rounds_half_up" }] } });

  assert.deepEqual(taskTestRows(ROWS_CONFIG, dir, ledger).map(({ test_function }) => test_function), ["rounds_half_up", "t2"]);
  const argvs = selectedPlans(ROWS_CONFIG, dir, ledger).plans.flatMap(({ argv }) => argv);
  assert.ok(argvs.includes("--test-name-pattern=^rounds_half_up$"), "pb test runs it by its new name");
  assert.ok(!argvs.includes("--test-name-pattern=^t1$"));
});

test("the task's test rows: before this attempt's list, the newest earlier attempt's stands", () => {
  const dir = listDir([rowOf("t1")], 1);
  const ledger = { ...buildLedger({}, 2), stages: [{ name: "code-tdd", status: "sent-back", attempt: 1 }] };
  assert.deepEqual(taskTestRows(ROWS_CONFIG, dir, ledger).map(({ test_id }) => test_id), ["t1"]);
});

// A test case the session cut before the build (the orders case left to a later unit) is off the task: a row a
// placeholders step still planned for it is no test pb rebuilds, runs or asks a done for.
test("the task's test rows: a row whose test case is cut is off the task, whatever its test id", () => {
  const dir = listDir([rowOf("t1", { test_case_id: "widget-saved" }), rowOf("t2", { test_case_id: "orders-held" })]);
  const ledger = buildLedger({ cut: [{ id: "orders-held", reason: "left until the orders unit is on the branch" }] });

  assert.deepEqual(taskTestRows(ROWS_CONFIG, dir, ledger).map(({ test_id }) => test_id), ["t1"]);
});

// Progress rule 2: a row names a test, and where it lives is the tree's fact, not the path stored when the row was made.
// Live: the orders tests moved from tests/test_a.py to tests/test_orders.py in a commit, and the build still ran the rows at
// the old path and stopped tests-red on 12 done rows that all passed in the renamed file.
const PY_CONFIG = { source_directory: ".", runners: { py: { command: "pytest", test_directory: "tests", file_pattern: "test_*.py", run_args: [], selector_template: ["{test_file}::{test_function}"] } }, default_runner: "py" };
const pyRow = (id, test_file, test_function = id) => ({ test_id: id, test_case_id: id, scenario_id: "s1", runner_id: "py", test_file, test_function });
const ORDERS_TESTS = "def test_total():\n    assert total([1, 2]) == 3\n\n\ndef test_count():\n    assert count([1, 2]) == 2\n";

test("the task's test rows: a row whose file was renamed follows its test to the file that declares it, and runs there", () => {
  const root = listDir([pyRow("test_total", "tests/test_a.py"), pyRow("test_count", "tests/test_a.py")], 1, { "tests/test_orders.py": ORDERS_TESTS, "tests/test_widget.py": "def test_widget():\n    pass\n" });
  const ledger = buildLedger({ perTest: { test_total: { selector: { runner_id: "py", test_file: "tests/test_a.py", test_function: "test_total" }, red: { done: true }, green: { done: true } } } });

  assert.deepEqual(taskTestRows(PY_CONFIG, root, ledger).map(({ test_file }) => test_file), ["tests/test_orders.py", "tests/test_orders.py"]);
  const argvs = selectedPlans(PY_CONFIG, root, ledger).plans.flatMap(({ argv }) => argv);
  assert.ok(argvs.includes("tests/test_orders.py::test_total") && argvs.includes("tests/test_orders.py::test_count"), argvs.join(" "));
  assert.ok(!argvs.some((word) => word.includes("test_a.py")), "nothing runs at the stale path");
});

test("the task's test rows: a deleted duplicate file's rows are covered by the rows that name their twins", () => {
  const root = listDir([pyRow("a-total", "tests/test_a.py", "test_total"), pyRow("orders-total", "tests/test_orders.py", "test_total"), pyRow("orders-count", "tests/test_orders.py", "test_count")], 1, { "tests/test_orders.py": ORDERS_TESTS });

  assert.deepEqual(taskTestRows(PY_CONFIG, root, buildLedger()).map(({ test_id }) => test_id), ["orders-total", "orders-count"]);
});

test("the task's test rows: a row whose file is still there stays where it is, whatever else declares its name", () => {
  const root = listDir([pyRow("test_total", "tests/test_a.py")], 1, { "tests/test_a.py": "def test_total():\n    pass\n", "tests/test_orders.py": ORDERS_TESTS });

  assert.deepEqual(taskTestRows(PY_CONFIG, root, buildLedger()).map(({ test_file }) => test_file), ["tests/test_a.py"]);
});

// ---------- finished tests ----------

const finished = (test_function) => ({ selector: { runner_id: "node", test_file: "tests/a.test.mjs", test_function }, red: { done: true }, green: { done: true } });

test("finished tests: a list that drops a finished test's row has it put back from perTest, as it was recorded", () => {
  const dir = listDir([rowOf("t2")]);
  const ledger = buildLedger({ perTest: { t1: finished("t1"), t3: finished("t3"), t4: { selector: { runner_id: "node", test_file: "tests/a.test.mjs", test_function: "t4" }, red: { done: true } } }, cut: [{ id: "t3", reason: "gone" }] });

  const rows = taskTestRows(ROWS_CONFIG, dir, ledger);

  assert.deepEqual(rows.map(({ test_id, test_function }) => ({ test_id, test_function })), [{ test_id: "t2", test_function: "t2" }, { test_id: "t1", test_function: "t1" }], "the finished t1 is back; a cut one and an unfinished one are not");
  assert.deepEqual(readersOf(/assertRowsKept/), []);
});

// ---------- final check results ----------

test("final check results: the run's ledger and pb's own on the unit, read and written through final-check-results.mjs alone", () => {
  assert.deepEqual(readersOf(/\b(?:ledger|unit|current|next|record|run)\??\.finalChecks\b|\(\{ finalChecks \}\) =>/), ["shared-node/final-check-results.mjs"]);
});

// pb final-check and pb final-check run kept their results apart: the draft and the pending checks read one, G:task-end
// and the report the other.
test("final check results: a check pb ran before the draft is one result beside the session's, never run again, and the draft is told of it", () => {
  const unit = { tasks: [{ title: "Task A", finalChecks: [{ id: "smoke", description: "Smoke passes", command: "true" }] }] };
  const ledger = { stage: { name: "pr-draft", status: "active", attempt: 1 }, stages: [], task: "Publish the pull request", finalChecks: [] };
  assert.deepEqual(pendingFinalChecks(unitFinalChecks(unit), ledger).map(({ id, task }) => [id, task]), [["1.smoke", "Task A"]]);

  const ran = withFinalChecks(ledger, [{ id: "1.smoke", description: "Smoke passes", result: "pass", note: "ok (exit 0)", at: "2026-12-22T10:00:00.000Z" }, { id: "live-smoke", result: "fail", note: "S4 timed out", at: "2026-12-22T10:01:00.000Z" }]);

  assert.deepEqual(pendingFinalChecks(unitFinalChecks(unit), ran), [], "a check pb ran once is not run again");
  assert.deepEqual(finalCheckResults(ran).map(({ id }) => id), ["1.smoke", "live-smoke"]);
  assert.deepEqual(failedFinalChecks(ran).map(({ id }) => id), ["live-smoke"]);
  assert.match(stageArgs(ran, ROOT, ROOT).task.description, /Final checks pb ran:\n- Smoke passes: pass \(ok \(exit 0\)\)\n- live-smoke: fail \(S4 timed out\)/);
});

// ---------- the suite's count ----------

const SHRINK_CONFIG = { runners: { node: { command: "node --test", test_directory: "tests", file_pattern: "*.test.mjs", run_args: [] } }, default_runner: "node" };
const counted = (count) => ({ runner: "node", argv: [], exitCode: 0, timedOut: false, excerpt: `ℹ tests ${count}\n` });

test("test-count shrink: no regex over the task approves it, and no done condition judges the count", () => {
  assert.deepEqual(readersOf(/approvedText|statesRemoval|statesTestsRemoved/), []);
  assert.doesNotMatch(textOf("shared-node/done-conditions.mjs"), /kind: "suite"|test count/);
});

// The human's G:publish answer settles a smaller suite: whatever the task text says, a lost file or a lower count is a doubt.
test("test-count shrink: a lower count or a lost test file is a doubt for G:publish, not a red suite; a file no runner reaches stays red", () => {
  const baseline = { runs: [counted(5)], reach: suiteReach(SHRINK_CONFIG, ["tests/a.test.mjs", "tests/old.test.mjs"]) };
  const facts = { baseline, reach: suiteReach(SHRINK_CONFIG, ["tests/a.test.mjs"]), config: SHRINK_CONFIG };

  const record = judgedShrink({ passed: true, runs: [counted(3)] }, facts);

  assert.equal(record.passed, true, "the suite is green");
  assert.equal(record.shrink, undefined);
  assert.deepEqual(record.shrank.map(({ kind }) => kind), ["lost", "count"]);
  assert.match(record.shrank.map(({ text }) => text).join("; "), /the suite runs 2 fewer tests: /);
  const unreached = judgedShrink({ passed: true, runs: [counted(5)] }, { ...facts, reach: suiteReach(SHRINK_CONFIG, ["tests/a.test.mjs", "tests/old.test.mjs", "elsewhere/b.test.mjs"]) });
  assert.equal(unreached.passed, false);
  assert.deepEqual(unreached.shrink.map(({ kind }) => kind), ["unreached"]);
});

// ---------- is pb stuck (the hold class) ----------

test("is pb stuck: the one failure pattern, holdFrom, classifies it; no gate keeps a class of its own", () => {
  assert.deepEqual(readersOf(/function hardStop\b|\bhardStop\(/), [], "no second classifier beside holdFrom");
  assert.match(textOf("shared-node/gates.mjs"), /\bholdFrom\(/, "an auto gate asks holdFrom whether pb is stuck");
});

// A record pb cannot read is its own bookkeeping, never a reason to stop (the second principle): an auto gate sets its
// decisions aside on the unit's questions all the same, and only a hold holdFrom names keeps it asking.
test("is pb stuck: an auto gate defers past a report it cannot read, and not past a stop", () => {
  const root = mkdtempSync(join(tmpdir(), "one-source-hold-"));
  mkdirSync(join(root, ".pairingbuddy", "run", "task"), { recursive: true });
  writeFileSync(join(root, ".pairingbuddy", "run", "task", "report.json"), "{not json");
  writeFileSync(join(root, ".pairingbuddy", "test-config.json"), '{"runners":{}}\n');
  const contract = loadStages(ROOT);
  const gate = { name: "G:scenarios", class: "continue" };
  const ledger = { ...makeLedger(), policy: { mode: "auto", source: "test" }, configHash: fileHash(join(root, ".pairingbuddy", "test-config.json")) };

  assert.notEqual(deferredAtGate(contract, ledger, gate, root, { questions: [] }), null, "an unreadable report is no stop");
  assert.equal(deferredAtGate(contract, { ...ledger, stop: { code: "step-failed", reason: "step-failed" } }, gate, root, { questions: [] }), null, "a stop holds the gate");
});

// ---------- three pairs that look alike and answer different questions ----------

test("look-alikes: each name says which question it answers, and each names the other", () => {
  assert.deepEqual(readersOf(/function sameProblem\b|export function classify\(/), [], "no name that could be either");
  assert.match(textOf("shared-node/gates.mjs"), /function answeredByFix\([\s\S]*?\n\}/, "a finding a kept fix answered, at any lines");
  assert.match(textOf("shared-node/lens-merge.mjs"), /export function sameFindingGroups/, "two lenses said one finding at one place");
  assert.match(textOf("shared-node/auto-route.mjs"), /DECISION_STOPS/, "what pb does first with a stop names whose call the stop is");
  assert.match(textOf("shared-node/stop-codes.mjs"), /STOP_ROUTES/, "whose call a stop is names what pb does first");
  assert.match(textOf("shared-node/d17.mjs"), /export function tableKinds\([\s\S]*commentDenial|commentDenial[\s\S]*export function tableKinds\(/, "the D17 table's kinds name the post check");
  assert.match(textOf("shared-node/repo-boundary.mjs"), /tableKinds/, "the post check names the D17 table's kinds");
});
