// The unit's questions list: doubts a run raised, each decided by pb at once and kept in run/unit.json, so G:publish lists
// them for the human's end review. Open questions an older pb left stay answerable.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { readFileSync } from "node:fs";

import { violations } from "./schema-check.mjs";
import { GO_ON_ANSWER, addQuestions, openQuestions, taskTitle } from "../../shared-node/questions.mjs";

const doubt = (n) => ({ step: "a reviewer", ambiguity: `Doubt ${n}?` });
const unit = (over = {}) => ({ unit: "T1a", tasks: [], commits: [], ...over });
const AT = "2026-12-22T00:00:00.000Z";
// Open questions as an older pb left them: no answer yet.
const leftOpen = (record, { gate, task, doubts }) => ({ ...record, questions: [...(record.questions ?? []), ...doubts.map(({ step, ambiguity }) => ({ gate, task: taskTitle(task), step, ambiguity }))] });

describe("the unit's questions list", () => {
  test("a run's doubts land on the unit with the gate and task that raised them, decided by pb", () => {
    const next = addQuestions(unit(), { gate: "G:task-end", task: "Task 1: one", doubts: [doubt(1)] }, { at: AT });

    assert.deepEqual(next.questions, [{ gate: "G:task-end", task: "Task 1: one", step: "a reviewer", ambiguity: "Doubt 1?", answer: GO_ON_ANSWER, answeredBy: "pb", answeredAt: AT, settled: "keep" }]);
    assert.deepEqual(openQuestions(next), { kept: [], count: 0 });
  });

  test("a doubt's suggested answers ride on its question: at most three, each a short line, none when it has none", () => {
    const long = "word ".repeat(30).trim();
    const doubts = [{ ...doubt(1), options: ["Always draft", " Draft on main only ", "", 7, long, "Never"] }, doubt(2)];

    const next = addQuestions(unit(), { gate: "G:task-end", task: "Task 1: one", doubts });

    assert.deepEqual(next.questions[0].options, ["Always draft", "Draft on main only", `${long.slice(0, 59).trimEnd()}…`]);
    assert.equal(next.questions[0].answer, "Always draft", "pb takes the first option");
    assert.equal("options" in next.questions[1], false, "no options key when the doubt has none");
  });

  test("a question keeps only its task's title, never the task's whole plan text", () => {
    const task = "Task 113: Critique the code path\n\n**Goal:** A full critique.\n\n**Acceptance criteria:**\n- Findings cite captures.";

    const next = addQuestions(unit(), { gate: "G:unit", task, doubts: [doubt(1)] });

    assert.equal(next.questions[0].task, "Task 113: Critique the code path");
  });

  test("every question is kept in full, however many: none is ever only counted, and none joins another", () => {
    const many = Array.from({ length: 23 }, (_, i) => doubt(i + 1));
    const once = addQuestions(unit(), { gate: "G:task-end", task: "Task 1: one", doubts: many });
    const twice = addQuestions(once, { gate: "G:task-end", task: "Task 1: one", doubts: [doubt(1)] });

    assert.equal(twice.questions.length, 24);
    assert.equal(twice.questions.at(-1).ambiguity, "Doubt 1?");
    assert.equal(Object.hasOwn(twice, "questionsMore"), false, "no bare count");
  });

  test("a bare count left by an older pb is never counted: only questions with their text are", () => {
    const next = { ...unit({ questions: [{ gate: "G:task-end", task: "T", step: "s", ambiguity: "Kept?" }] }), questionsMore: 6 };

    assert.equal(openQuestions(next).count, 1);
  });
});

describe("questions a finished task probably settled", () => {
  test("once the task ends with the suite passing, its open questions are marked probably settled, others untouched", async () => {
    const { answerQuestion, markLikelySettled } = await import("../../shared-node/questions.mjs");
    let asked = leftOpen(unit(), { gate: "G:task-end", task: "Task 1: one", doubts: [doubt(1), doubt(2)] });
    asked = leftOpen(asked, { gate: "G:task-end", task: "Task 2: two", doubts: [doubt(3)] });
    const answered = answerQuestion(asked, 2, "Keep it.", "t1");

    const next = markLikelySettled(answered, "Task 1: one\n\n**Goal:** the whole text");

    assert.deepEqual(next.questions.map((q) => q.likelySettled === true), [true, false, false]);
    assert.equal(openQuestions(next).count, 2, "nothing is answered for the human");
  });

  test("the human closes every probably-settled question at once: answered, kept, and nothing left for the session to settle", async () => {
    const { answeredQuestions, closeLikelySettled, markLikelySettled } = await import("../../shared-node/questions.mjs");
    let asked = leftOpen(unit(), { gate: "G:task-end", task: "Task 1: one", doubts: [doubt(1), doubt(2)] });
    asked = markLikelySettled(leftOpen(asked, { gate: "G:task-end", task: "Task 2: two", doubts: [doubt(3)] }), "Task 1: one");

    const { unit: next, closed } = closeLikelySettled(asked, "t9");

    assert.equal(closed, 2);
    assert.deepEqual(next.questions.slice(0, 2).map(({ answer, answeredAt, settled }) => ({ answer, answeredAt, settled })), Array(2).fill({ answer: "Settled: the task that raised it ended with its full suite passing.", answeredAt: "t9", settled: "keep" }));
    assert.equal(openQuestions(next).count, 1);
    assert.deepEqual(answeredQuestions(next), []);
  });
});

describe("answering a question for you", () => {
  test("an answered question leaves the open count but stays on the list with its answer", async () => {
    const { answerQuestion } = await import("../../shared-node/questions.mjs");
    const asked = leftOpen(unit(), { gate: "G:task-end", task: "Task 1: one", doubts: [doubt(1), doubt(2)] });

    const next = answerQuestion(asked, 2, "  Yes, drafts always.  ", "2026-11-26T10:00:00.000Z");

    assert.deepEqual(next.questions[1], { gate: "G:task-end", task: "Task 1: one", step: "a reviewer", ambiguity: "Doubt 2?", answer: "Yes, drafts always.", answeredAt: "2026-11-26T10:00:00.000Z" });
    assert.deepEqual(openQuestions(next), { kept: [next.questions[0]], count: 1 });
  });

  test("the human's answer at the end review reverses pb's: their words stand, and the next boundary settles them afresh", async () => {
    const { answerQuestion, answeredQuestions } = await import("../../shared-node/questions.mjs");
    const decided = addQuestions(unit(), { gate: "G:task-end", task: "Task 1: one", doubts: [doubt(1)] }, { at: AT });

    const next = answerQuestion(decided, 1, "Rework: split the totals", "t2");

    assert.deepEqual(next.questions[0], { gate: "G:task-end", task: "Task 1: one", step: "a reviewer", ambiguity: "Doubt 1?", answer: "Rework: split the totals", answeredAt: "t2" });
    assert.deepEqual(answeredQuestions(next).map(({ n }) => n), [1]);
  });
});

describe("settling an answered question at the task boundary", () => {
  test("an answer waits to be settled, and settling records whether it means rework", async () => {
    const { answerQuestion, answeredQuestions, settleQuestion } = await import("../../shared-node/questions.mjs");
    const asked = leftOpen(unit(), { gate: "G:task-end", task: "Task 1: one", doubts: [doubt(1), doubt(2), doubt(3)] });
    const answered = answerQuestion(answerQuestion(asked, 1, "Keep it.", "t1"), 3, "Change it.", "t2");

    assert.deepEqual(answeredQuestions(answered).map(({ n, answer }) => ({ n, answer })), [{ n: 1, answer: "Keep it." }, { n: 3, answer: "Change it." }]);

    const settled = settleQuestion(settleQuestion(answered, 1, "keep"), 3, "rework", "Rework 1 in T1a: Doubt 3?");

    assert.deepEqual(answeredQuestions(settled), []);
    assert.equal(settled.questions[0].settled, "keep");
    assert.deepEqual([settled.questions[2].settled, settled.questions[2].rework], ["rework", "Rework 1 in T1a: Doubt 3?"]);
  });
});

describe("an answer an older pb kept at the rework ceiling", () => {
  const CEILING = "A rework was asked for, but the unit had reached the ceiling of 5 rework rounds, so it is a doubt for your review instead: Should a retried order cancel heal itself?";
  const kept = (over) => unit({ questions: [{ gate: "session", task: "Task 3: cancel an order", step: "the session", ambiguity: "Should a retried order cancel heal itself?", answer: "Yes, it is a bug: make the cancel resume where it stopped.", answeredAt: AT, settled: "keep", ...over }, { kind: "note", gate: "session", task: "Task 3: cancel an order", note: CEILING }] });

  test("the human's answer comes back to be settled as the rework it was, and settling reopens it", async () => {
    const { answeredQuestions, settleQuestion, settleVerb } = await import("../../shared-node/questions.mjs");
    const [back] = answeredQuestions(kept({}));

    assert.equal(back.n, 1);
    assert.equal(settleVerb(back), "rework");
    assert.equal(settleQuestion(kept({}), 1, "rework", "Rework 6 in T1a: x").questions[0].rework, "Rework 6 in T1a: x");
  });

  test("a declared behaviour change pb answered comes back too", async () => {
    const { answeredQuestions } = await import("../../shared-node/questions.mjs");
    assert.deepEqual(answeredQuestions(kept({ answeredBy: "pb", changes: "behaviour" })).map(({ n }) => n), [1]);
  });

  test("pb's own rework at the ceiling, or an answer kept with no ceiling note, stays settled", async () => {
    const { answeredQuestions } = await import("../../shared-node/questions.mjs");
    assert.deepEqual(answeredQuestions(kept({ answeredBy: "pb" })), []);
    assert.deepEqual(answeredQuestions(unit({ questions: [kept({}).questions[0]] })), []);
  });
});

describe("the rework task an answer adds", () => {
  test("its plan text names the unit, the question and the answer, on one bounded title line", async () => {
    const { reworkTask } = await import("../../shared-node/questions.mjs");
    const question = { task: "Task 1: one", ambiguity: `Should **every** PR\nbe a draft ${"x".repeat(200)}?`, answer: "Yes,\n  always." };

    const { title, text } = reworkTask("T1a Solo", 2, question);

    assert.ok(title.startsWith("Rework 2 in T1a Solo: Should every PR be a draft x"));
    assert.ok(title.length <= 100 && title.endsWith("…"), title);
    assert.equal(text.split("\n")[0], `- [ ] **${title}**`);
    assert.match(text, /\*\*The question \(from Task 1: one\):\*\* Should every PR be a draft x+\?/);
    assert.match(text, /\*\*The human's answer:\*\* Yes, always\./);
    assert.match(text, /\*\*Acceptance criteria:\*\*\n  - The work already done follows the answer\.\n  - The full suite, lint and format pass: a final check pb runs itself/);
  });
});

describe("placing the rework task in the plan", () => {
  const plan = [
    "## Tasks",
    "### T1: tracer",
    "#### PR: T1a Solo",
    "- [x] **Task 1: one**",
    "  body one",
    "- [ ] **Task 2: two**",
    "  body two",
    "#### PR: T1b Next",
    "- [ ] **Task 3: three**",
    "",
  ].join("\n");

  test("it goes before the unit's first unticked task, so it runs next", async () => {
    const { insertTaskInUnit } = await import("../../shared-node/plan-text.mjs");
    const { parsePlan } = await import("../../shared-node/plan.mjs");

    const next = insertTaskInUnit(plan, "T1a Solo", "- [ ] **Rework 1 in T1a Solo: why?**\n\n  body\n");

    assert.deepEqual(parsePlan(next).units[0].tasks.map(({ title }) => title), ["Task 1: one", "Rework 1 in T1a Solo: why?", "Task 2: two"]);
    assert.equal(parsePlan(next).next.title, "Rework 1 in T1a Solo: why?");
    assert.deepEqual(parsePlan(next).problems, []);
  });

  test("in a unit with every task ticked it goes after the last one, before the next unit", async () => {
    const { insertTaskInUnit } = await import("../../shared-node/plan-text.mjs");
    const { parsePlan } = await import("../../shared-node/plan.mjs");
    const done = plan.replace("- [ ] **Task 2: two**", "- [x] **Task 2: two**");

    const next = insertTaskInUnit(done, "T1a Solo", "- [ ] **Rework 1 in T1a Solo: why?**\n\n  body\n");

    assert.deepEqual(parsePlan(next).units.map(({ unit, tasks }) => [unit, tasks.map(({ title }) => title)]), [["T1a Solo", ["Task 1: one", "Task 2: two", "Rework 1 in T1a Solo: why?"]], ["T1b Next", ["Task 3: three"]]]);
  });

  test("a plan with no such unit is refused", async () => {
    const { insertTaskInUnit } = await import("../../shared-node/plan-text.mjs");

    assert.throws(() => insertTaskInUnit(plan, "T9z Gone", "- [ ] **x**\n"), /no unit T9z Gone/);
  });
});

test("a rework task names the question's task by title even when an old record kept the task's whole plan text", async () => {
  const { reworkTask } = await import("../../shared-node/questions.mjs");

  const { text } = reworkTask("T1a", 1, { task: "Task 4: four\n\n**Goal:** Lots of text.", ambiguity: "Why?", answer: "Because." });

  assert.ok(text.includes("**The question (from Task 4: four):** Why?"), text);
});

describe("suggested answers in the records", () => {
  const schemaOf = (name) => JSON.parse(readFileSync(new URL(`../../contracts/schemas/${name}`, import.meta.url), "utf8"));
  // Every object schema that describes a doubt: it requires step and ambiguity.
  const doubtSchemas = (node, found = []) => {
    if (node && typeof node === "object") {
      if (Array.isArray(node.required) && node.required.includes("step") && node.required.includes("ambiguity")) found.push(node);
      for (const value of Object.values(node)) doubtSchemas(value, found);
    }
    return found;
  };

  test("the ledger's and the unit's doubt records accept the suggested answers", () => {
    for (const name of ["ledger.schema.json", "unit.schema.json"]) {
      const found = doubtSchemas(schemaOf(name));
      assert.ok(found.length > 0, name);
      for (const schema of found) {
        assert.deepEqual(violations(schema, { gate: "G:task-end", task: "Task 1: one", step: "a reviewer", ambiguity: "Doubt?", options: ["Yes", "No"] }).filter((v) => !/gate|task/.test(v)), [], name);
      }
    }
  });
});
