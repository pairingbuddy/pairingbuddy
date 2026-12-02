// What still needs the human, read the same way by every surface: an entry stops being current once it is answered,
// cleared, superseded by a later event, or ended with its task, and then moves to a short resolved list.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { deferredStanding, needsYou, unitNeeds } from "../../shared-node/needs-you.mjs";

const question = (ambiguity, extra = {}) => ({ gate: "G:task-end", task: "Task 1: one", step: "making the test pass", ambiguity, ...extra });

describe("the unit's questions", () => {
  test("split into the ones to ask, the probably settled ones and the answered ones", () => {
    const unit = { questions: [question("Open?"), question("Settled?", { likelySettled: true }), question("Answered?", { answer: "yes" })] };

    const { ask, settled, answered } = unitNeeds(unit);

    assert.deepEqual(ask.map((q) => q.ambiguity), ["Open?"]);
    assert.deepEqual(settled.map((q) => q.ambiguity), ["Settled?"]);
    assert.deepEqual(answered.map((q) => q.ambiguity), ["Answered?"]);
  });
});

describe("a doubt an auto pass set aside", () => {
  const unit = {
    questions: [
      question("Open?", { notes: ["tidying the code: Open, asked in other words?"] }),
      question("Settled?", { likelySettled: true }),
      question("Answered?", { answer: "yes" }),
    ],
  };

  test("is asked while its unit question is open", () => {
    assert.equal(deferredStanding({ ambiguity: "Open?" }, unit), "ask");
  });

  test("is asked through its question when it was joined to one as a repeat", () => {
    assert.equal(deferredStanding({ ambiguity: "Open, asked in other words?" }, unit), "ask");
  });

  test("is counted with the probably settled ones once its task ended green", () => {
    assert.equal(deferredStanding({ ambiguity: "Settled?" }, unit), "settled");
  });

  test("is resolved once the human answered its question", () => {
    assert.equal(deferredStanding({ ambiguity: "Answered?" }, unit), "answered");
  });

  test("is asked when no unit is known, as before", () => {
    assert.equal(deferredStanding({ ambiguity: "Open?" }, null), "ask");
  });
});

const finding = (label, stage, round, extra = {}) => ({ kind: "finding", key: `${stage}:${label}`, label, stage, round, ...extra });

describe("a finding the review left with the human", () => {
  test("stops being current once a later round of the same review looked again", () => {
    const { items, resolved } = needsYou([finding("Old claim", "code-safety-net", 1), finding("New claim", "code-safety-net", 2), finding("Draft claim", "pr-draft", 1)]);

    assert.deepEqual(items.map((item) => item.label), ["New claim", "Draft claim"]);
    assert.deepEqual(resolved.map(({ label, why }) => [label, why]), [["Old claim", "the review ran again later"]]);
  });

  test("of a task that ended under the auto policy is one line with a count, not one entry each", () => {
    const { items } = needsYou([finding("One", "code-safety-net", 1, { taskEnded: "auto" }), finding("Two", "code-safety-net", 1, { taskEnded: "auto" }), { kind: "stop", key: "stop", label: "It stopped." }]);

    assert.deepEqual(items.map(({ kind, count }) => [kind, count]), [["findings-left", 2], ["stop", undefined]]);
  });

  test("of a task the human ended stops being current: they saw it at the end of the task", () => {
    const { items, resolved } = needsYou([finding("One", "code-safety-net", 1, { taskEnded: "human" })]);

    assert.deepEqual(items, []);
    assert.deepEqual(resolved.map(({ why }) => why), ["you ended the task with it left as is"]);
  });
});
