// A task the human skipped reads as skipped in the pane and on the plan page, and is never the one the plan has reached.
import "./isolated-tmpdir.mjs";
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { parsePlan } from "../../shared-node/plan.mjs";
import { firstUnticked, humanWords } from "../../shared-node/plan-window.mjs";

const PLAN = "## Tasks\n\n### Tracer 1\n\n- [ ] **Task 1: Save caches**\n  Skipped by the human: no gain\n- [ ] **Task 2: Add totals**\n";

describe("skipped task words", () => {
  test("reads skipped and is passed over", () => {
    const { units } = parsePlan(PLAN);
    const reached = firstUnticked(units);

    assert.equal(reached.title, "Task 2: Add totals");
    assert.equal(humanWords(units[0].tasks[0], reached), "skipped");
  });
});
