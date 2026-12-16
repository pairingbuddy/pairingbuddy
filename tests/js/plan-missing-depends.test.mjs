// Scenarios: plan-missing-depends. A unit that uses what an earlier unit of the same plan adds must name it (or a unit that
// depends on it) in a Depends on line, or pb builds it on the base without that work: duplicated work and merge conflicts.
// Units declare what they add with an "Adds:" line; the plan check flags a later unit whose task text names one of those
// with no Depends on chain leading to the unit that adds it. Pure tests of shared-node/plan.mjs.
// Never use { skip } here: the JS suite treats skipped tests as failures.
import "./isolated-tmpdir.mjs";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { letterChainNotices, parsePlan } from "../../shared-node/plan.mjs";

// A plan of tracer units, each { name, lines (Depends on, Adds, PR, Legacy lines under the heading), task, body }.
const planOf = (units) =>
  ["# Plan", "", "## Tasks", "", ...units.flatMap(({ name, lines = [], task, body }) => [`### ${name}`, "", ...lines, "", `- [ ] **${task}**`, "", `  ${body}`, ""])].join("\n");

const stageUnit = { name: "T8a: Stage", lines: ["Adds: `shared-node/plan-sequence.mjs`, plan-sequence"], task: "Task 1: Add the stage", body: "Create the plan-sequence stage." };

describe("plan-adds-line", () => {
  // An "Adds:" line under a unit heading lists, comma separated, what the unit adds; backticks and spaces around a name drop
  test("adds-line-sets-adds", () => {
    const result = parsePlan(planOf([stageUnit, { name: "T9: Other", task: "Task 2: Other", body: "Other work." }]));

    assert.deepEqual(
      result.units.map(({ unit, adds }) => ({ unit, adds })),
      [
        { unit: "T8a: Stage", adds: ["shared-node/plan-sequence.mjs", "plan-sequence"] },
        { unit: "T9: Other", adds: [] },
      ],
    );
    assert.deepEqual(result.problems, []);
  });
});

const extendUnit = (lines = []) => ({ name: "T8c: Extend", lines, task: "Task 3: Extend plan-sequence", body: "Teach the plan-sequence stage to order units." });

describe("plan-missing-depends", () => {
  // A later unit whose task text names what an earlier unit adds, with no Depends on line, is a format problem naming both units, the name and the line to add
  test("unit-using-an-earlier-units-addition-without-depends-on-is-a-problem", () => {
    const { problems } = parsePlan(planOf([stageUnit, extendUnit()]));

    assert.deepEqual(problems, [
      'the unit "T8c: Extend" uses "plan-sequence", which the earlier unit "T8a: Stage" adds, but no Depends on line leads it to "T8a: Stage", so pb would build it on the base without that work: add "Depends on: T8a: Stage" under its heading, or depend on a unit that depends on it',
    ]);
  });
});

describe("plan-missing-depends-linked", () => {
  // A Depends on line naming the unit that adds it, directly or through a unit that depends on it, is no problem
  test("direct-or-chained-depends-on-is-no-problem", () => {
    const middle = { name: "T8b: Middle", lines: ["Depends on: T8a: Stage"], task: "Task 2: Middle", body: "Middle work." };

    assert.deepEqual(parsePlan(planOf([stageUnit, extendUnit(["Depends on: T8a: Stage"])])).problems, [], "a direct Depends on line");
    assert.deepEqual(parsePlan(planOf([stageUnit, middle, extendUnit(["Depends on: T8b: Middle"])])).problems, [], "a chain through T8b");
  });

  // An earlier unit already in (a PR: line, or Legacy: accepted) needs no Depends on line, nor does a later unit already in
  test("units-already-in-are-left-out", () => {
    const published = { ...stageUnit, lines: [...stageUnit.lines, "PR: https://example.com/pr/1"] };
    const legacy = { ...stageUnit, lines: [...stageUnit.lines, "Legacy: accepted"] };

    assert.deepEqual(parsePlan(planOf([published, extendUnit()])).problems, [], "the earlier unit has a PR");
    assert.deepEqual(parsePlan(planOf([legacy, extendUnit()])).problems, [], "the earlier unit is accepted as legacy");
    assert.deepEqual(parsePlan(planOf([stageUnit, extendUnit(["PR: https://example.com/pr/2"])])).problems, [], "the later unit has a PR");
  });

  // A name counts only as a whole word: plan-sequencer does not use plan-sequence; a path holding it as a segment does
  test("names-match-whole-words-only", () => {
    const other = (body) => ({ name: "T9: Other", task: "Task 9: Other", body });

    assert.deepEqual(parsePlan(planOf([stageUnit, other("Wire the plan-sequencer.")])).problems, [], "a longer word holding the name");
    assert.equal(parsePlan(planOf([stageUnit, other("Edit shared-node/plan-sequence.mjs.")])).problems.length, 1, "the file path");
  });

  // A later unit naming nothing an earlier unit adds, and a unit naming what it adds itself, is no problem
  test("unrelated-or-own-names-are-no-problem", () => {
    const own = { name: "T9: Own", lines: ["Adds: report-page"], task: "Task 9: Report", body: "Build the report-page." };

    assert.deepEqual(parsePlan(planOf([stageUnit, own])).problems, []);
  });
});

// A unit as parsePlan makes one, for the letter-chain rule.
const unitOf = (unit, tracer, extra = {}) => ({ unit, tracer, pr: null, legacy: false, dependsOn: null, adds: [], tasks: [], ...extra });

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
