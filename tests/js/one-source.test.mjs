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
import { changedConfigs, fileHash } from "../../shared-node/gates.mjs";
import { edgeGapStates, withUntestedGaps } from "../../shared-node/edge-behaviour.mjs";
import { fullRunStanding, suiteAtHead } from "../../shared-node/full-suite.mjs";
import { humanQueue, pendingProposals } from "../../shared-node/human-queue.mjs";
import { readLedger } from "../../shared-node/ledger.mjs";
import { questionCounts } from "../../shared-node/needs-you.mjs";
import { taskDone } from "../../shared-node/plan.mjs";
import { healHumanQueue } from "../../shared-node/question-recovery.mjs";
import { QuestionRefused, answerQuestion, settleQuestion } from "../../shared-node/questions.mjs";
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
  assert.deepEqual(readersOf(/(?:function|const) (?:pendingProposals|notesOf)\b/), ["shared-node/human-queue.mjs"]);
  for (const reader of ["shared-node/questions-page.mjs", "shared-node/report.mjs", "shared-node/gates.mjs", "mod/inputs.ts", "mod/pb-questions.ts"]) {
    assert.match(textOf(reader), /human-queue\.mjs/, `${reader} reads the queue through its one reader`);
  }
});

test("the human's queue: an older pb's open note and config proposal come back through the one reader after the heal, and a note cannot be settled", () => {
  const root = mkdtempSync(join(tmpdir(), "one-source-queue-"));
  const run = join(root, ".pairingbuddy", "run");
  mkdirSync(run, { recursive: true });
  const question = { gate: "G:task-end", task: "Task 2", step: "review", ambiguity: "Keep the old name?" };
  writeFileSync(join(run, "unit.json"), JSON.stringify({ branch: "feat/x", baseSha: "b", tasks: [], questions: [question], openNotes: [{ gate: "G:task-end", task: "Rework 2", note: "a stale comment (a.mjs:3)" }] }));
  const lines = { apply: "!pb human config apply 1", refuse: "!pb human config refuse 1" };
  writeFileSync(join(run, "config-proposals.json"), JSON.stringify({ proposals: [{ n: 1, file: "test-config.json", key: "lint_commands", old: [], new: ["npm run lint"], reason: "run the checks", status: "pending", lines }] }));

  healHumanQueue(root);

  const unit = JSON.parse(readFileSync(join(run, "unit.json"), "utf8"));
  assert.deepEqual(humanQueue(unit).map(({ kind, number }) => ({ kind, number })), [{ kind: "question", number: 1 }, { kind: "note", number: 2 }, { kind: "proposal", number: 3 }]);
  assert.equal(humanQueue(unit)[1].note, "a stale comment (a.mjs:3)");
  assert.deepEqual(pendingProposals(unit), [{ n: 1, change: "the lint_commands change in test-config.json", ...lines }]);
  assert.deepEqual(questionCounts(unit), { open: 1, settled: 0 }, "the pane, the band and /pb-questions count the question alone");
  assert.equal(Object.hasOwn(unit, "openNotes"), false);
  assert.equal(existsSync(join(run, "config-proposals.json")), false, "the old store is gone, so nothing reads it again");
  assert.throws(() => answerQuestion(unit, 2, "fix it", "2026-12-22T00:00:00Z"), QuestionRefused);
  assert.throws(() => settleQuestion({ ...unit, questions: unit.questions.map((entry, i) => (i === 1 ? { ...entry, answer: "x" } : entry)) }, 2, "keep"), /note/);
  assert.equal(healHumanQueue(root), null, "a healed queue heals nothing twice");
});

test("the human's queue: with no unit open, an older pb's proposals wait on the plan-level list", () => {
  const root = mkdtempSync(join(tmpdir(), "one-source-queue-"));
  const run = join(root, ".pairingbuddy", "run");
  mkdirSync(run, { recursive: true });
  writeFileSync(join(run, "config-proposals.json"), JSON.stringify({ proposals: [{ n: 1, file: "git-config.json", key: "pr.title_template", old: null, new: "x", reason: "r", status: "refused" }] }));

  healHumanQueue(root);

  const plan = JSON.parse(readFileSync(join(run, "plan-questions.json"), "utf8"));
  assert.deepEqual(humanQueue(plan).map(({ kind, status }) => ({ kind, status })), [{ kind: "proposal", status: "refused" }]);
  assert.deepEqual(pendingProposals(plan), [], "a refused proposal waits on nobody");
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
