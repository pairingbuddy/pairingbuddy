// Scenarios: plan-missing-depends. Which unit builds on which is the human's plan: pb never guesses a missing Depends on
// line from words (a refusal of every plan verb on a heuristic), and gives a notice only for a lettered tracer opening after
// a parked earlier letter. Pure tests of shared-node/plan.mjs.
// Never use { skip } here: the JS suite treats skipped tests as failures.
import "./isolated-tmpdir.mjs";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { letterChainNotices, parsePlan } from "../../shared-node/plan.mjs";

// A plan of tracer units, each { name, lines (Depends on, Adds, PR, Legacy lines under the heading), task, body }.
const planOf = (units) =>
  ["# Plan", "", "## Tasks", "", ...units.flatMap(({ name, lines = [], task, body }) => [`### ${name}`, "", ...lines, "", `- [ ] **${task}**`, "", `  ${body}`, ""])].join("\n");

const stageUnit = { name: "T8a: Stage", lines: ["Adds: `shared-node/plan-sequence.mjs`, plan-sequence"], task: "Task 1: Add the stage", body: "Create the plan-sequence stage." };

describe("plan-missing-depends", () => {
  test("a later unit naming what an earlier unit builds, with no Depends on line, is no problem: the plan stands as written", () => {
    const stage = { name: "T8a: Stage", lines: ["Adds: `shared-node/plan-sequence.mjs`, plan-sequence"], task: "Task 1: Add the stage", body: "Create the plan-sequence stage." };
    const extend = { name: "T8c: Extend", task: "Task 3: Extend plan-sequence", body: "Teach the plan-sequence stage to order units." };

    assert.deepEqual(parsePlan(planOf([stage, extend])).problems, []);
  });
});

// A unit as parsePlan makes one, for the letter-chain rule.
const unitOf = (unit, tracer, extra = {}) => ({ unit, tracer, pr: null, legacy: false, dependsOn: null, tasks: [], ...extra });

describe("plan-letter-chain-notice", () => {
  // A unit opening after a parked, unpublished unit of the same tracer number with an earlier letter (T8a before T8b), with
  // no Depends on line leading to it, gets a notice naming both units and the Depends on line to add
  test("unit-after-a-parked-earlier-letter-gets-a-notice", () => {
    const units = [unitOf("Stage", "T8a: Stage"), unitOf("Use", "T8b: Use")];

    assert.deepEqual(letterChainNotices(units, "Use", ["Stage"]), [
      'unit "Use" (T8b) follows "Stage" (T8a), which is parked and not published, but no Depends on line leads it there: it opens on the base without that work. If it builds on "Stage", add "Depends on: Stage" under its heading and open it again, or the two pull requests duplicate work and conflict at merge',
    ]);
  });

  // No notice when a Depends on line leads there, when the earlier unit is published or not parked, when the numbers differ,
  // when the earlier letter comes later, or when the tracer has no letter
  test("no-notice-without-an-unlinked-parked-earlier-letter", () => {
    const stage = (extra) => unitOf("Stage", "T8a: Stage", extra);
    const use = (extra) => unitOf("Use", "T8b: Use", extra);

    assert.deepEqual(letterChainNotices([stage(), use({ dependsOn: "Stage" })], "Use", ["Stage"]), [], "a Depends on line");
    assert.deepEqual(letterChainNotices([stage({ pr: "https://example.com/pr/1" }), use()], "Use", ["Stage"]), [], "published");
    assert.deepEqual(letterChainNotices([stage(), use()], "Use", []), [], "not parked");
    assert.deepEqual(letterChainNotices([unitOf("Stage", "T7a: Stage"), use()], "Use", ["Stage"]), [], "another number");
    assert.deepEqual(letterChainNotices([unitOf("Stage", "T8c: Stage"), use()], "Use", ["Stage"]), [], "a later letter");
    assert.deepEqual(letterChainNotices([stage(), unitOf("Use", "T8: Use")], "Use", ["Stage"]), [], "no letter");
  });

  // Tracer names in the TB<n><letter> and Tracer <n><letter> forms read the same way
  test("tb-and-tracer-forms-are-read", () => {
    assert.equal(letterChainNotices([unitOf("Stage", "TB8a: Stage"), unitOf("Use", "TB8b: Use")], "Use", ["Stage"]).length, 1);
    assert.equal(letterChainNotices([unitOf("Stage", "Tracer 8a: Stage"), unitOf("Use", "Tracer 8b: Use")], "Use", ["Stage"]).length, 1);
  });
});
