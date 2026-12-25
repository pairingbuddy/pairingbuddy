// Every ask pb puts to the human can be answered whenever the human is there. Live, 2026-12-23: two units' G:publish
// questions ran to thousands of characters (the body summary, the comment, every decision pb made in the unit), too long
// for the question box, so they stayed parked; and seven leak findings were seven separate allows, each picked as
// "Allow the leak", that only took hold one publish attempt at a time. Two rules: every ask fits the box, its full detail
// a page away; every decision is kept until pb needs it, one per unit.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ASK_LABEL_MAX, ASK_TEXT_MAX } from "../../shared-node/bounded-ask.mjs";
import { gateQuestion } from "../../shared-node/gates.mjs";
import { lineChoices } from "../../shared-node/ask-evidence.mjs";
import { allowLeak, leakRefusalText, pendingLeaks } from "../../shared-node/leak-check.mjs";

const FULL_AT = "/repo/.pairingbuddy/run/question.md";
const long = (words) => `${words} `.repeat(40).trim();
const many = (n, make) => Array.from({ length: n }, (_, i) => make(i));

test("a G:publish ask with a huge body and many decisions fits the question box and names where it is in full", () => {
  const facts = {
    title: "feat: add export",
    body: `## Summary\n\n${long("The export writes every row.")}\n`,
    bodyAt: "/repo/.pairingbuddy/run/pr-body.md",
    coordination: long("A comment for the reviewers."),
    drafterNotes: long("A note from the drafter."),
    handled: many(9, (i) => ({ task: `Task ${i}`, ambiguity: long("Which format?"), answer: long("csv"), answeredBy: "pb" })),
    changes: many(5, () => long("pb set the runner.")),
    accepted: many(5, () => ({ task: "Task 1", finding: long("A finding."), note: long("Accepted.") })),
    notes: many(5, () => ({ task: "Task 2", note: long("An open note.") })),
    doubts: many(9, () => ({ step: "a reviewer", ambiguity: long("Unsure of the edge.") })),
  };

  const { question, header, options } = gateQuestion("G:publish", { reason: "questions for you are open: 9", facts, fullAt: FULL_AT });

  assert.ok(question.length <= ASK_TEXT_MAX, `the question is ${question.length} characters`);
  assert.match(question, /^Pull request: feat: add export\n/, "it opens with its title");
  assert.ok(question.includes(`…\n(in full: ${FULL_AT})\n`), question);
  assert.match(question, /\nOpen it despite these\?$/, "the ask itself is never cut");
  assert.ok(header.length <= 12 && options.every(({ label }) => label.length <= ASK_LABEL_MAX));
});

const SEVEN = many(7, (i) => ({ kind: "email", where: `src/file${i}.js`, shown: `a…@… (${10 + i} chars)`, fingerprint: `f${i}` }));
const runDir = () => mkdtempSync(join(tmpdir(), "leak-"));

test("seven leak findings of one unit are one decision: allow them all, or refuse", () => {
  const pending = pendingLeaks(runDir(), SEVEN);

  const message = leakRefusalText(pending, (verb) => `pb human ${verb}`);
  const choices = lineChoices({ lines: message.match(/pb human leak \w+(?: all)?/g) });

  assert.deepEqual(choices.map(({ label }) => label), ["Allow all", "Refuse"]);
  for (const { where } of SEVEN) assert.ok(message.includes(where), "each finding is named for the page");
});

test("allowing them before the next publish attempt is kept, and that attempt lets them through", () => {
  const dir = runDir();
  pendingLeaks(dir, SEVEN);

  allowLeak(dir);
  const next = pendingLeaks(dir, SEVEN);

  assert.deepEqual(next, [], "the next attempt finds nothing left to ask");
});
