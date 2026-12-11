// What still needs the human, read the same way by every surface: an entry stops being current once it is answered,
// cleared, superseded by a later event, or ended with its task, and then moves to a short resolved list.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { deferredStanding, needsYou, questionCounts, unitNeeds } from "../../shared-node/needs-you.mjs";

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

describe("the counts every surface shows", () => {
  test("are the open questions the unit can list, and how many of them are probably settled; a bare count is never shown", () => {
    const unit = { questions: [question("Open?"), question("Settled?", { likelySettled: true }), question("Answered?", { answer: "yes" })], questionsMore: 2 };

    assert.deepEqual(questionCounts(unit), { open: 2, settled: 1 });
  });

  test("are none for no unit", () => {
    assert.deepEqual(questionCounts(null), { open: 0, settled: 0 });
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

  test("of a task the human ended stays one entry each: they chose to leave it, and the report keeps their choice", () => {
    const { items, resolved } = needsYou([finding("One", "code-safety-net", 1, { taskEnded: "human" }), finding("Two", "code-safety-net", 1, { taskEnded: "human" })]);

    assert.deepEqual(items.map((item) => item.label), ["One", "Two"]);
    assert.deepEqual(resolved, []);
  });

  test("a single one of an auto-ended task keeps its own entry: a group of one says less", () => {
    assert.deepEqual(needsYou([finding("One", "code-safety-net", 1, { taskEnded: "auto" })]).items.map((item) => item.kind), ["finding"]);
  });
});

describe("a set-aside doubt as an entry", () => {
  const unit = { questions: [question("Settled?", { likelySettled: true }), question("Answered?", { answer: "yes" })] };
  const deferred = (ambiguity) => ({ kind: "deferred", key: ambiguity, label: ambiguity, ambiguity });

  test("answered by the human is resolved, probably settled is left to the settled line, open is asked", () => {
    const { items, resolved } = needsYou([deferred("Answered?"), deferred("Settled?"), deferred("Open?")], { unit });

    assert.deepEqual(items.map((item) => item.label), ["Open?"]);
    assert.deepEqual(resolved.map(({ label, why }) => [label, why]), [["Answered?", "you answered it"]]);
  });
});

describe("tests that passed before their code", () => {
  const covered = (id, guard) => ({ kind: "covered", key: id, label: id, id, ...(guard ? { guard } : {}) });

  test("to check by hand are one line with a count; a guard kept with no human stays its own decision", () => {
    const { items } = needsYou([covered("a"), covered("b", "no-human"), covered("c"), covered("d", "existing")]);

    assert.deepEqual(items.map(({ kind, count, id }) => [kind, count ?? id]), [["covered-group", 3], ["covered", "b"]]);
  });
});

describe("a stall", () => {
  test("stops being current once the run moved on after it", () => {
    const { items, resolved } = needsYou([
      { kind: "stall", key: "s1", label: "stalled at the review", standing: false },
      { kind: "stall", key: "s2", label: "stalled at the build", standing: true },
    ]);

    assert.deepEqual(items.map((item) => item.label), ["stalled at the build"]);
    assert.deepEqual(resolved.map(({ why }) => why), ["the run went on after it"]);
  });
});

describe("the same entry twice", () => {
  test("is listed once", () => {
    const held = { kind: "held", key: "held:post it", label: "post it" };

    assert.deepEqual(needsYou([held, { ...held }]).items.map((item) => item.key), ["held:post it"]);
  });
});
