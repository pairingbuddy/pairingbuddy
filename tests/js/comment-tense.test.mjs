// The comment pb would post as the human reads as not posted yet everywhere it is shown before pb publish posts it, and as
// posted only once it was: the human must never think pb posted something it did not.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { fullQuestion, gateQuestion } from "../../shared-node/gates.mjs";
import { parkedWait } from "../../shared-node/parked-view.mjs";
import { postedLine, toPostLine } from "../../shared-node/pr-comment.mjs";

const COMMENT = "Merge after #12: it builds on that branch.";
const POLICY = "the gate policy is default, not auto";
const TO_POST = `Will be posted as you when you publish: ${COMMENT}`;
const PAST = /Comment posted on it|(^|\n|\. )Posted as you/;

const publishLedger = (question) => ({ stop: null, needsHuman: { gate: "G:publish", reason: POLICY, question } });

// Every place the G:publish question is built or shown before pb publish ran: the ask, the full question file, a refresh's
// ask, and the parked unit's ask (/pb-questions), fresh and as an older pb stored it.
const BEFORE_POSTING = {
  "the ask": () => gateQuestion("G:publish", { reason: POLICY, facts: { title: "T", coordination: COMMENT } }).question,
  "the full question file": () => fullQuestion("G:publish", { reason: POLICY, facts: { title: "T", coordination: COMMENT } }),
  "a refresh's ask": () => gateQuestion("G:publish", { reason: POLICY, refresh: true, facts: { title: "T", coordination: COMMENT } }).question,
  "the parked unit's ask": () => parkedWait({ id: "001-x", unit: "X", kind: "publish" }, publishLedger(gateQuestion("G:publish", { reason: POLICY, facts: { title: "T", coordination: COMMENT } }))).ask,
  "the parked unit's ask from a question an older pb stored": () => parkedWait({ id: "001-x", unit: "X", kind: "publish" }, publishLedger({ question: `Pull request: T\nComment posted on it as you: ${COMMENT}\nOpen it?` })).ask,
};

describe("a comment not posted yet never reads as posted", () => {
  for (const [place, shown] of Object.entries(BEFORE_POSTING)) {
    test(`${place} says the comment will be posted as the human when they publish`, () => {
      const text = shown();

      assert.ok(text.includes(TO_POST), text);
      assert.doesNotMatch(text, PAST);
    });
  }
});

describe("the two wordings", () => {
  test("before posting, the line says it will be posted when the human publishes, on one line", () => {
    assert.equal(toPostLine(`  ${COMMENT}\n`), TO_POST);
  });

  test("after posting, the line says it was posted as the human", () => {
    assert.equal(postedLine(COMMENT), `Posted as you: ${COMMENT}`);
  });
});

// pb publish posts no comment on a pull request the unit record marks commented (one pb already commented on, or the PR
// a fix unit was opened for), so the question says that text is not posted, and the publish choice does not post it.
test("on a pull request pb posts no comment on, the question says the comment is not posted, and the publish choice does not post it", () => {
  const { question, options } = gateQuestion("G:publish", { reason: POLICY, facts: { title: "T", coordination: COMMENT, commented: true } });

  assert.ok(question.split("\n").includes(`Not posted, since pb posts no comment on this pull request: ${COMMENT}`), question);
  assert.equal(question.includes("Will be posted"), false, question);
  assert.doesNotMatch(question, PAST);
  assert.equal(options.find(({ label }) => label === "publish").description, "Yes, push the branch and send the pull request.");
});
