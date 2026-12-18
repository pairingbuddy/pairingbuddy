// What still needs the human, read the same way by every surface: an entry stops being current once it is answered,
// cleared, superseded by a later event, or ended with its task, and then moves to a short resolved list.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { deferredStanding, forYou, forYouHead, forYouMarker, forYouNames, forYouSettled, forYouSummary, needsYou, questionCounts, unitNeeds } from "../../shared-node/needs-you.mjs";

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

// Live, 2026-12-16: STATUS said "15 questions for you · 13 probably settled · 2 parked units wait", and the human could not
// tell which needed an answer. One count every surface reads: the parked units that wait, plus the open questions that are
// not probably settled. The probably settled ones are counted apart: one choice in /pb-questions closes them all.
describe("what waits for you", () => {
  const parked = (unit) => ({ id: unit, unit, kind: "publish", what: "its pull request waits for your approval", ask: "", options: ["Publish"] });
  const settledOnes = Array.from({ length: 13 }, (_, i) => question(`Settled ${i}?`, { likelySettled: true }));
  const live = { questions: [...settledOnes, question("Which port?"), question("Keep the old flag?"), question("Done?", { answer: "yes" })], parked: [parked("T11b Planning and design-ux views"), parked("T12c1 Guardian and solo-progress")] };

  test("counts the parked units and the open questions not probably settled, and the probably settled apart", () => {
    const { need, settled, names } = forYou(live);

    assert.deepEqual([need, settled], [4, 13]);
    assert.deepEqual(names, ["T11b Planning and design-ux views", "T12c1 Guardian and solo-progress", "Task 1 ×2"], "two questions about one task are one name, counted");
  });

  // Live, 2026-12-16: the names line read "pb unit rebase left merge 992a472 with…", the start of a question's text.
  test("names a question by a short label of what it is about, never by the start of its text", () => {
    const rebase = { gate: "session", task: "between tasks", step: "the session", ambiguity: "pb unit rebase left merge 992a472 with conflict markers in 29 files" };
    const mend = { gate: "session", task: "Mend 2 in feat/worktrees-by-default: resolve the conflicts the merge left", step: "the session", ambiguity: "In #159 Mend 2, the test full-suite-passes runs the whole suite" };
    const headed = { ...rebase, header: "Base merge" };

    assert.deepEqual(forYou({ questions: [rebase, mend, headed], unitName: "feat/worktrees-by-default" }).names, ["feat/worktrees-by-default", "Mend 2 in feat/worktrees-by-default", "Base merge"], "between tasks: its unit; else its task's id; a header first of all");
    assert.deepEqual(forYou({ questions: [rebase] }).names, ["a question between tasks"], "with no unit named, still no question text");
  });

  test("is nothing with no questions and no parked unit", () => {
    assert.deepEqual(forYou({}), { need: 0, settled: 0, names: [] });
    assert.deepEqual(forYou({ questions: null, parked: undefined }), { need: 0, settled: 0, names: [] });
  });

  test("says the split the same way in every summary", () => {
    assert.equal(forYouSummary({ need: 4, settled: 13 }), "4 need your answer, 13 probably settled");
    assert.equal(forYouSummary({ need: 1, settled: 0 }), "1 needs your answer");
    assert.equal(forYouSummary({ need: 0, settled: 2 }), "nothing needs your answer, 2 probably settled");
  });

  test("leads the pane's row with what needs an answer, and the probably settled ones on their own dimmer line", () => {
    assert.equal(forYouHead({ need: 4, settled: 13 }), "4 need your answer · /pb-questions");
    assert.equal(forYouSettled({ need: 4, settled: 13 }), "13 probably settled, one click to close");
    assert.equal(forYouSettled({ need: 4, settled: 0 }), null);
  });

  test("with only probably settled ones, the row says them and where to close them, with no second line", () => {
    assert.equal(forYouHead({ need: 0, settled: 13 }), "13 probably settled, one click to close · /pb-questions");
    assert.equal(forYouSettled({ need: 0, settled: 13 }), null);
  });

  test("has no row when nothing waits", () => {
    assert.equal(forYouHead({ need: 0, settled: 0 }), null);
  });
});

// Finish before starting: at the cap on unfinished units, with every one of them waiting on the human, the build waits and
// FOR YOU says why no new unit opens.
describe("the cap on unfinished units", () => {
  test("at the cap with every unfinished unit waiting, the FOR YOU head says no new unit opens until one finishes", () => {
    assert.equal(forYouHead({ need: 3, settled: 0, capped: 3 }), "3 units wait for you; no new unit until one finishes · /pb-questions");
    assert.equal(forYouHead({ need: 1, settled: 0, capped: 1 }), "1 unit waits for you; no new unit until one finishes · /pb-questions");
    assert.equal(forYouHead({ need: 3, settled: 0 }), "3 need your answer · /pb-questions");
  });

  test("forYou marks the cap only when it holds and every unfinished unit waits on the human", () => {
    const parked = [{ unit: "T8a" }, { unit: "T8b" }, { unit: "T9a" }];
    assert.equal(forYou({ parked, unfinished: { count: 3, cap: 3 } }).capped, 3);
    assert.equal(forYou({ parked, unfinished: { count: 4, cap: 3 } }).capped, undefined, "an unfinished unit that does not wait can still move");
    assert.equal(forYou({ parked, unfinished: { count: 3, cap: 4 } }).capped, undefined, "below the cap a new unit can open");
    assert.equal(forYou({ parked, unfinished: { count: 3, cap: 0 } }).capped, undefined, "a cap of 0 is off");
    assert.equal(forYou({ parked }).capped, undefined);
  });

  test("the band's marker says the cap holds when there is room for it, else the shorter forms", () => {
    assert.equal(forYouMarker(3, 80, 3), "◆ 3 wait for you; no new unit · /pb-questions");
    assert.equal(forYouMarker(3, 20, 3), "◆ 3 need you");
  });
});

describe("the names of what waits", () => {
  test("are listed in full when they fit", () => {
    assert.equal(forYouNames(["T11b", "T12c1"], 80), "T11b · T12c1");
  });

  test("show at most three, then count the rest", () => {
    assert.equal(forYouNames(["a", "b", "c", "d", "e"], 80), "a · b · c · +2 more");
  });

  test("cut a long name at a word with an ellipsis", () => {
    const line = forYouNames(["Which port should the export server listen on when the default one is taken by another app?"], 200);

    assert.ok(line.endsWith("…"), line);
    assert.ok([...line].length <= 40, line);
  });

  test("never pass the width: names give way to the count, and the last one left is cut", () => {
    const names = ["T11b Planning and design-ux views", "T12c1 Guardian and solo-progress", "Which port?"];
    for (const width of [20, 30, 45, 60, 90]) {
      const line = forYouNames(names, width);
      assert.ok([...line].length <= width, `${width}: ${line}`);
    }
    assert.equal(forYouNames(names, 45), "T11b Planning and design-ux views · +2 more");
  });

  test("are no line when there are none", () => {
    assert.equal(forYouNames([], 80), null);
  });
});

describe("the band's marker", () => {
  test("says how many need you and where to answer, shorter as the room shrinks", () => {
    assert.equal(forYouMarker(2, 80), "◆ 2 need you · /pb-questions");
    assert.equal(forYouMarker(1, 80), "◆ 1 needs you · /pb-questions");
    assert.equal(forYouMarker(2, 15), "◆ 2 need you");
    assert.equal(forYouMarker(12, 5), "◆ 12");
  });

  test("is nothing when nothing needs you", () => {
    assert.equal(forYouMarker(0, 80), "");
  });
});
