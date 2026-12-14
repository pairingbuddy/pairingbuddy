// The chaos soak (tests/js/chaos-night.mjs plays each night): the session is never let end or ask while a step exists,
// everything that can be built is built, nothing is pushed, and the night ends at one queue for the human. The nights are
// split over three files, and the JS suite runs each file in parts side by side (tests/js_suite.py, JS_PARTS).
import "./slow-tier.mjs";
import "./isolated-tmpdir.mjs";
import { after } from "node:test";
import { test } from "./test-parts.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { git as unitGit, readUnitRecord } from "./publish-fixture.mjs";
import { planFile } from "./publishable-unit-fixture.mjs";
import { removeTempDirs } from "./real-cli-repo.mjs";
import { AUDIT_FAULTS, STAGE_FAULTS, night, parkedUnits, unitOpenIn } from "./chaos-night.mjs";

after(removeTempDirs);

// The audit's faults, on the same three-unit plan: dead workflows, failed starts, a red suite a rerun clears, the test run's
// own files. On 00799e1 a dead workflow left its stage "running" for ever, so the Stop hook let the turn end.
const AUDIT_NIGHTS = [[11, 0.5, ["dead"]], [12, 0.5, ["start-failed"]], [13, 0.5, ["tests-red"]], [14, 0.8, ["written"]], [15, 0.4, ["dead", "dead", "dead", "dead"]]];
for (const [seed, faultRate, first] of AUDIT_NIGHTS) {
  test(`chaos, audit seed ${seed} (first: ${first.join(", ")}): dead workflows, failed starts, a flaky red suite and the test run's files never end the night early`, async () => {
    const seen = await night(seed, faultRate, { faults: [...STAGE_FAULTS, ...AUDIT_FAULTS], first });
    const where = `faults: ${JSON.stringify(seen.faults)}; other: ${String(seen.other ?? "").slice(0, 600)}`;

    assert.deepEqual(seen.endedWhileWorkMoved, [], `the Stop hook let the turn end while pb had a step. ${where}`);
    assert.deepEqual(seen.askedWhileWorkMoved, [], `AskUserQuestion was let through while pb had a step. ${where}`);
    assert.ok(seen.queue, `the night ends at the human's queue. ${where}`);
    assert.equal(seen.gh.prCreates().length, 0, "no pull request was opened");
    const plan = readFileSync(planFile(seen.repo), "utf8");
    const parked = parkedUnits(seen.repo);
    const waitsOnDecision = (name) => parked.some(({ unit, kind }) => unit === name && kind === "decision") || (unitOpenIn(seen.repo) && readUnitRecord(seen.repo).unit === name);
    assert.ok(/- \[x\] \*\*Task C\*\*/.test(plan) || waitsOnDecision("Report"), `Report is built or waits on a decision. ${where}`);
  });
}

// Two units whose first task is a human's, in a row, before an independent unit: the night builds the independent one. On
// 00799e1 the plan stepped past only one, so nothing was found past the second.
const HUMAN_ROW_PLAN = [
  "# Plan", "", "## Tasks", "", "### Tracer 1: Data", "",
  "#### PR: Export", "", "- [x] **Task A**", "", "  Add the export.", "",
  "#### PR: Sign one", "", "- [ ] **Task H1: [HUMAN] Sign off one**", "", "  Sign it.", "",
  "#### PR: Sign two", "", "- [ ] **Task H2: [HUMAN] Sign off two**", "", "  Sign it.", "",
  "#### PR: Report", "", "- [ ] **Task C**", "", "  Add the report.", "",
].join("\n");

test("chaos, two [HUMAN] units in a row: the independent unit after them is built", async () => {
  const seen = await night(21, 0, { plan: HUMAN_ROW_PLAN });
  const where = `other: ${String(seen.other ?? "").slice(0, 600)}`;

  assert.deepEqual(seen.endedWhileWorkMoved, [], where);
  assert.match(readFileSync(planFile(seen.repo), "utf8"), /- \[x\] \*\*Task C\*\*/, `Report was built. ${where}`);
});
