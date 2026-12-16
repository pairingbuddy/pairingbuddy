// A parked unit's ask shows only its own unit's questions (live, 2026-12-16: T8a's publish question in /pb-questions listed
// three answered "Rework from PR 159" items. They were questions about the plan, raised between units for another unit's
// pull request, which T8a carried in when it opened). G:publish lists as answered only the unit's own answered questions
// (handledQuestions), and a question stored before that rule has the plan's answered lines left out when a parked unit is
// asked. And the dialog's header always fits its 12 characters, count included (it showed "Parked 1 of ").
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { gateQuestion } from "../../shared-node/gates.mjs";
import { handledQuestions } from "../../shared-node/questions.mjs";
import { DIALOG_HEADER_MAX, dialogHeader, parkedWait } from "../../shared-node/parked-view.mjs";

const POLICY = "the gate policy is default, not auto";
const planAnswered = (unit) => ({ gate: "plan", task: "the plan", step: "the session", ambiguity: `Rework from PR 159 for ${unit}: keep the branch?`, answer: "Rework", settled: "keep" });
const planOpen = { gate: "plan", task: "the plan", step: "the session", ambiguity: "Should the plan split T9?" };
const own = (unit) => [
  { gate: "G:task-end", task: `${unit} task`, step: "a reviewer", ambiguity: `${unit} own answered doubt`, answer: "Keep it", settled: "keep" },
  { gate: "session", task: `${unit} task`, step: "the session", ambiguity: `${unit} own answered by pb`, answer: "Rework", answeredBy: "pb", settled: "rework" },
  { gate: "G:task-end", task: `${unit} task`, step: "a reviewer", ambiguity: `${unit} own open doubt` },
];

// Each unit carried the plan's questions in when it opened, as takePlanQuestions does, beside its own.
const UNITS = ["T8a", "T8b", "T9a", "T9b"].map((name) => ({ name, unit: { unit: name, questions: [planAnswered("an earlier unit"), planOpen, ...own(name)] } }));

// The G:publish question pb gate eval stores for a unit, as the parked entry keeps it.
function storedPublish({ unit, questions }) {
  const handled = handledQuestions({ questions });
  return gateQuestion("G:publish", { reason: POLICY, facts: { title: `${unit} title`, body: "Body.\n", ...(handled.length === 0 ? {} : { handled }) }, fullAt: "/repo/.pairingbuddy/run/question.md" });
}

const askOf = (id, unit, question) => parkedWait({ id, unit, kind: "publish" }, { needsHuman: { gate: "G:publish", question } }).ask;

describe("each parked unit's ask holds only its own unit's questions", () => {
  for (const { name, unit } of UNITS) {
    test(name, () => {
      const ask = askOf(`00-${name}`, name, storedPublish(unit));

      assert.match(ask, new RegExp(`${name} own answered doubt`));
      assert.match(ask, new RegExp(`${name} own answered by pb`));
      assert.doesNotMatch(ask, /Rework from PR 159/, "no answered question about the plan");
      for (const other of UNITS.filter((u) => u.name !== name)) assert.doesNotMatch(ask, new RegExp(other.name), `nothing of ${other.name}`);
    });
  }

  test("a question stored before the rule has the plan's answered lines left out, and the unit's own kept", () => {
    const legacy = { question: ["Pull request: feat: x", "Answered by you (the plan): Rework from PR 159: keep the branch? → Rework", "Answered by pb (the plan): Rework from PR 159: more? → Rework", "Answered by you (T8a task): T8a own answered doubt → Keep it", "Publish this pull request?"].join("\n"), header: "Publish", options: [] };

    const ask = askOf("001-t8a", "T8a", legacy);

    assert.doesNotMatch(ask, /Rework from PR 159|\(the plan\)/);
    assert.match(ask, /T8a own answered doubt/);
  });

  test("the full question it folds to is the parked unit's own copy, never the open unit's", () => {
    const question = { question: "Pull request: x\n+ 1 more: /repo/.pairingbuddy/run/question.md", header: "Publish", options: [] };

    assert.match(askOf("001-t8a", "T8a", question), /\/repo\/\.pairingbuddy\/parked\/001-t8a\/\.pairingbuddy\/run\/question\.md/);
  });
});

describe("the dialog header fits, with its count", () => {
  for (const label of ["Parked", "Q"]) {
    for (const total of [1, 2, 9, 10, 99, 100, 999, 1000]) {
      test(`${label}, ${total}`, () => {
        for (const at of [1, total]) {
          const header = dialogHeader(label, at, total);
          assert.ok(header.length <= DIALOG_HEADER_MAX, `"${header}" is longer than ${DIALOG_HEADER_MAX}`);
          assert.ok(header.endsWith(String(total)), `"${header}" names the count ${total}`);
          assert.ok(header.includes(String(at)), `"${header}" names the place ${at}`);
        }
      });
    }
  }

  test("as the walks showed it while it fits", () => {
    assert.equal(dialogHeader("Q", 1, 2), "Q 1 of 2");
    assert.equal(dialogHeader("Parked", 1, 2), "Parked 1/2");
  });
});
