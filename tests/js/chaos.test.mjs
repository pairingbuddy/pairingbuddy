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

const SEEDS = [1, 2, 3, 4, 5];

// Seeds 7 and 8 fail most stage runs, so some stage runs out of its reruns and its unit waits on a decision while the rest
// of the plan goes on.
const NIGHTS = [[1, 0.4], [2, 0.4], [3, 0.4], [4, 0.4], [5, 0.4], [6, 0.4], [7, 0.8], [8, 0.8]].filter(([seed]) => SEEDS.includes(seed));
for (const [seed, faultRate] of NIGHTS) {
  test(`chaos, seed ${seed}: the session is never let end or ask while work can move, all that can be built is built, nothing is pushed, and the night ends at one queue`, async () => {
    const seen = await night(seed, faultRate);
    const where = `faults: ${JSON.stringify(seen.faults)}; conflict: ${seen.conflict}; other: ${String(seen.other ?? "").slice(0, 600)}`;

    assert.deepEqual(seen.endedWhileWorkMoved, [], `the Stop hook let the turn end while pb had a step. ${where}`);
    assert.deepEqual(seen.askedWhileWorkMoved, [], `AskUserQuestion was let through while pb had a step. ${where}`);
    assert.ok(seen.queue, `the night ends at the human's queue. ${where}`);
    assert.match(seen.queue, /\/pb-questions/);
    assert.equal(seen.gh.prCreates().length, 0, "no pull request was opened");
    assert.equal(unitGit(seen.repo, "ls-remote", "--heads", "origin").split("\n").filter(Boolean).every((line) => line.endsWith("refs/heads/main")), true, "nothing but main is on the remote");
    // Everything buildable is built: each unit's task is done, or its unit waits on the human for a decision about it.
    const plan = readFileSync(planFile(seen.repo), "utf8");
    const parked = parkedUnits(seen.repo);
    const waitsOnDecision = (name) => parked.some(({ unit, kind }) => unit === name && kind === "decision") || (unitOpenIn(seen.repo) && readUnitRecord(seen.repo).unit === name);
    assert.ok(/- \[x\] \*\*Task C\*\*/.test(plan) || waitsOnDecision("Report"), `Report is built or waits on a decision. ${where}`);
    // Import depends on Export: unbuilt only while it, or Export under it, waits on a decision.
    assert.ok(/- \[x\] \*\*Task B\*\*/.test(plan) || waitsOnDecision("Import") || waitsOnDecision("Export"), `Import is built or waits on a decision. ${where}`);
  });
}

