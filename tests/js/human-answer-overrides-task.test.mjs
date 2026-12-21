// Scenario: a human's answer about a task changes the task. Every stage of the task reads its text with the human's
// answers to its questions after it, marked as overriding the text, and an answer counts as a change, so the stage that
// stopped on the question runs again. Live (2026-12-21): the task said to drop the old tables, the human answered "keep
// them", pb kept the answer as guidance only, and the stages followed the task text into the same stop twice.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { futileOf, nextAction } from "../../shared-node/next-action.mjs";
import { gatesFor } from "../../shared-node/gates.mjs";
import { readStageInputs, stageTask } from "../../shared-node/stage-inputs.mjs";
import { loadStages } from "../../shared-node/stages.mjs";
import { addTypedNote } from "../../shared-node/typed-record.mjs";

const pluginRoot = fileURLToPath(new URL("../..", import.meta.url));
const TASK = "Task 3: Move to the new tables\nThe migration drops the old widgets and orders_v2 tables.";
const ASKED = "Drop the old widgets and orders_v2 tables, as the task says?";
const KEEP = "Do not drop the old tables; create the new ones next to them; remove nothing; a later task drops them.";

function repoWith(questions) {
  const root = mkdtempSync(join(tmpdir(), "pb-answer-"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "start"], { cwd: root });
  mkdirSync(join(root, ".pairingbuddy", "run"), { recursive: true });
  writeUnit(root, questions);
  return root;
}

const writeUnit = (root, questions) => writeFileSync(join(root, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "T3", questions }));
const question = (more) => ({ gate: "session", task: "Task 3: Move to the new tables", step: "the session", ambiguity: ASKED, ...more });
const ledgerOf = (more = {}) => ({ taskType: "new_feature", task: TASK, stage: { name: "code-scenarios", status: "active", runId: null, attempt: 2, startedAt: new Date().toISOString() }, stages: [], gates: {}, tests: {}, stop: null, needsHuman: null, spend: { agents: 0, tokens: 0, tokensKnown: false }, ...more });
const startedDescription = (action) => JSON.parse(/with the args (\{.*?\})\. /.exec(action)?.[1] ?? "null")?.task?.description;

test("the next stage starts on the task text with the human's answer after it, marked as overriding the text", (t) => {
  const others = [question({ task: "Task 4: Drop the old tables", ambiguity: "Drop them now?", answer: "Yes, drop them." }), question({ ambiguity: "Name the index?", answer: "pb picked one", answeredBy: "pb" }), question({ ambiguity: "Still open?" })];
  const root = repoWith([question({ answer: KEEP, answeredAt: "2026-12-21T10:00:00Z" }), ...others]);
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const description = startedDescription(nextAction(loadStages(pluginRoot), ledgerOf(), root, pluginRoot));

  assert.equal(description, `${TASK}\n\nThe human decided (overrides the task text above):\n- ${ASKED} Answer: ${KEEP}`);
});

test("a task with no answer of the human's starts on its text as it is", (t) => {
  const root = repoWith([question({})]);
  t.after(() => rmSync(root, { recursive: true, force: true }));

  assert.equal(startedDescription(nextAction(loadStages(pluginRoot), ledgerOf(), root, pluginRoot)), TASK);
});

test("words the human typed at a stop (pb human parked, the tap) change the task the same way", (t) => {
  const root = repoWith([]);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const stopped = ledgerOf({ stop: { code: "commit-plan-unusable", reason: "the mend would remove the old tables", why: ASKED, seq: 1 } });

  addTypedNote(root, stopped, KEEP, gatesFor(loadStages(pluginRoot), "new_feature"));

  assert.equal(stageTask(root, TASK), `${TASK}\n\nThe human decided (overrides the task text above):\n- ${ASKED} Answer: ${KEEP}`);
});

test("a stage stopped on the question runs again once the human answers it: the answer changes the task it reads", (t) => {
  const root = repoWith([question({})]);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const stop = { code: "commit-plan-unusable", reason: "the mend would remove the old tables", seq: 1, inputs: readStageInputs(root, TASK) };
  const ledger = ledgerOf({ stop, stage: { name: "code-scenarios", status: "active", runId: "r1", attempt: 2, startedAt: new Date().toISOString() } });
  assert.equal(futileOf(ledger, root).futile, true, "with nothing changed the rerun is futile");

  writeUnit(root, [question({ answer: KEEP, answeredAt: "2026-12-21T10:00:00Z" })]);

  assert.equal(futileOf(ledger, root).futile, false);
});
