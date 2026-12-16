// The one rule for words the human types in place of a listed choice (live, 2026-12-16: a parked unit at G:type was
// offered "Type something", and pb refused the words typed there). Every question pb asks takes typed words: they never
// approve anything, they send the step back with the words as guidance (or, where nothing can be sent back, take the
// question's "no" with the words kept). At G:type, a task type the words name is the type.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { baseLedger } from "./ledger-fixture.mjs";
import { approvalQuestion, configQuestion } from "../../shared-node/config-wait.mjs";
import { gateAnswer, gateQuestion, gatesFor, goOnQuestion, statedTypeOf } from "../../shared-node/gates.mjs";
import { loadStages, runTypeOf } from "../../shared-node/stages.mjs";
import { namedType, typedRule } from "../../shared-node/typed-answer.mjs";
import { recordTyped, typedNote } from "../../shared-node/typed-record.mjs";

const TYPES = ["new_feature", "bug_fix", "refactoring", "config_change", "spike"];
const LIVE = "new_feature: stopping with a clear message when the Workflow tool is missing is new behaviour and needs its own test";

test("typed words name a task type in any spelling", () => {
  for (const [text, type] of [
    [LIVE, "new_feature"],
    ["This is a New Feature", "new_feature"],
    ["it is a bug-fix", "bug_fix"],
    ["BugFix", "bug_fix"],
    ["just a refactor", "refactoring"],
    ["REFACTORING only", "refactoring"],
    ["a config change", "config_change"],
    ["config_change", "config_change"],
    ["spike it first", "spike"],
  ]) {
    assert.equal(namedType(text, TYPES), type, text);
  }
});

test("typed words that name no task type, or two, bind no type", () => {
  assert.equal(namedType("the classifier missed the new test", TYPES), null);
  assert.equal(namedType("not a refactoring, a bug fix", TYPES), null);
  assert.equal(namedType("new_feature", ["bug_fix"]), null, "only a type pb runs counts");
});

test("at G:type typed words are a redo bound to the type they name", () => {
  assert.deepEqual(typedRule({ gate: "G:type" }, LIVE, TYPES), { answer: "redo", taskType: "new_feature", does: typedRule({ gate: "G:type" }, "", TYPES).does });
  assert.equal(typedRule({ gate: "G:type" }, "look again at the tests", TYPES).taskType, null);
  assert.match(typedRule({ gate: "G:type" }, "", TYPES).does, /new_feature, bug_fix, refactoring, config_change, spike/);
});

test("each question pb asks takes typed words as its documented answer", () => {
  const expected = [
    [{ gate: "G:scenarios" }, "redo"],
    [{ gate: "G:task-end" }, "redo"],
    [{ gate: "G:publish" }, "redo"],
    [{ gate: "G:review", wait: "go-on" }, "redo"],
    [{ gate: "config-changed" }, "Stop"],
    [{ gate: "config-approval" }, "Not now"],
    [null, "go-on"],
  ];
  for (const [needsHuman, answer] of expected) {
    const rule = typedRule(needsHuman, "words", TYPES);
    assert.equal(rule.answer, answer, JSON.stringify(needsHuman));
    assert.equal(rule.taskType, null);
    assert.ok(rule.does.length > 0, "the help line says what typed words do");
  }
});

// ---------- the family: every question pb asks, answered with typed words ----------

const contract = loadStages(fileURLToPath(new URL("../..", import.meta.url)));
const WORDS = "the second scenario misses the empty list";

// Every question pb stores in needsHuman for the session to ask: each gate of each task type, the go-on question after the
// human's stop, and the two config waits.
function everyQuestion() {
  const asks = Object.keys(contract.taskTypes).flatMap((taskType) =>
    gatesFor(contract, taskType).map((gate) => ({ taskType, stage: gate.stage, needsHuman: { gate: gate.name, reason: "a doubt", seq: 3, question: gateQuestion(gate.name, { taskType }) } })),
  );
  const stopped = { gates: { "G:scenarios": { source: "human", answer: "stop" } }, stop: { code: "human-stopped", reason: "the human answered stop at G:scenarios", seq: 2 } };
  return [
    ...asks,
    { taskType: "bug_fix", stage: "code-scenarios", ...stopped, needsHuman: { gate: "G:scenarios", wait: "go-on", reason: "stopped", seq: 3, question: goOnQuestion("G:scenarios") } },
    { taskType: "bug_fix", stage: "code-tdd", needsHuman: { gate: "config-changed", reason: "changed", seq: 3, question: configQuestion() } },
    { taskType: "config_change", stage: "code-safety-net", needsHuman: { gate: "config-approval", reason: "no globs", seq: 3, question: approvalQuestion() } },
  ];
}

const askedLedger = ({ taskType, stage, needsHuman, gates = {}, stop = null }) => ({
  ...baseLedger(), taskType, seq: 3, gates, stop, needsHuman,
  stage: { name: stage, status: "done", runId: "r1", attempt: 1 }, stages: [{ name: stage, status: "done" }],
});

for (const asked of everyQuestion()) {
  const name = `${asked.taskType} ${asked.needsHuman.gate}${asked.needsHuman.wait ? ` (${asked.needsHuman.wait})` : ""}`;
  test(`typed words at ${name} are taken in the session and land as the documented answer`, () => {
    const ledger = askedLedger(asked);
    const { question } = asked.needsHuman;
    const gates = gatesFor(contract, asked.taskType);

    const answer = gateAnswer(ledger, { questions: [question], answers: { [question.question]: WORDS } });
    const after = recordTyped(ledger, WORDS, { gates, types: contract.migratedTypes });
    const note = typedNote(ledger, WORDS, gates);

    assert.equal(answer, typedRule(asked.needsHuman, WORDS).answer, "the session's typed words are not refused");
    assert.equal(after.needsHuman, null, "the question is answered");
    assert.equal(note.feedback, WORDS, "the words are kept as guidance");
    if (answer === "redo") {
      const sent = gates.find((gate) => gate.name === asked.needsHuman.gate).stage;
      assert.equal(after.stages.find((stage) => stage.name === sent)?.status ?? after.stage.status, "redo", "the step goes back");
      assert.equal(note.agent, sent, "the stage sent back reads the words");
      assert.equal(after.stop, null, "a redo leaves the run going");
    }
    if (answer === "Stop") assert.equal(after.stop?.code, "human-stopped");
    if (answer === "Not now") assert.equal(after.configApproval, undefined, "typed words never confirm");
  });
}

test("typed words at G:type that name a type bind the redone classification to it", () => {
  const ledger = askedLedger({ taskType: "bug_fix", stage: "intake", needsHuman: { gate: "G:type", reason: "unsure", seq: 3, question: gateQuestion("G:type", { taskType: "bug_fix" }) } });

  const after = recordTyped(ledger, LIVE, { gates: gatesFor(contract, "bug_fix"), types: contract.migratedTypes });

  assert.equal(after.stage.status, "redo", "intake runs again");
  assert.equal(statedTypeOf(contract, after), "new_feature", "the next G:type passes on the human's type");
  assert.equal(runTypeOf(contract, after.task, "bug_fix"), "new_feature", "whatever intake returns, the type is the human's");
  assert.ok(after.task.startsWith(ledger.task), "the task keeps its own words first");
  const again = recordTyped({ ...after, needsHuman: ledger.needsHuman, stage: ledger.stage }, "no, a bug fix", { gates: gatesFor(contract, "bug_fix"), types: contract.migratedTypes });
  assert.equal(statedTypeOf(contract, again), "bug_fix", "a later answer replaces the earlier one");
});
