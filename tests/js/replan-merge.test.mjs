// Scenario: re-plan rewrites only unchecked tasks. Checked tasks and PR: lines survive byte for byte.
// Pure rules of the merge of a re-planned task list into a plan that holds checked and unchecked tasks.
import { test } from "node:test";
import assert from "node:assert/strict";

test("checked-tasks-byte-identical", async () => {
  const { mergeReplan } = await import("../../shared-node/replan.mjs");
  const checkedOne = [
    "- [x] **Task 1: Finished work**",
    "  Done  already,   with odd   spacing.",
    "  Acceptance: it works\t",
    "  Files: a.mjs",
  ].join("\n");
  const checkedTwo = ["- [X] **Task 2: Also finished**", "  Files: b.mjs"].join("\n");
  const plan = ["# Plan", "", "## Unit A", "", checkedOne, "", checkedTwo, "", "- [ ] **Task 3: Open work**", "  Files: c.mjs", ""].join("\n");
  const replanned = [
    "# Plan",
    "",
    "## Unit A",
    "",
    "- [x] **Task 1: Finished work**",
    "  Done already.",
    "  Files: a.mjs",
    "",
    checkedTwo,
    "",
    "- [ ] **Task 3: Reworked open work**",
    "  Files: c.mjs, d.mjs",
    "",
  ].join("\n");

  const merged = mergeReplan(plan, replanned);

  assert.ok(merged.plan.includes(checkedOne), "the first checked task block is byte-identical, description, criteria and files lines included");
  assert.ok(merged.plan.includes(checkedTwo), "the second checked task block is byte-identical");
});

test("unchecked-tasks-replaced", async () => {
  const { mergeReplan } = await import("../../shared-node/replan.mjs");
  const checkedOne = ["- [x] **Task 1: Finished work**", "  Files: a.mjs"].join("\n");
  const checkedTwo = ["- [x] **Task 2: Also finished**", "  Files: b.mjs"].join("\n");
  const plan = [
    "# Plan",
    "",
    checkedOne,
    "",
    "- [ ] **Task 3: Old open work**",
    "  Files: c.mjs",
    "",
    checkedTwo,
    "",
    "- [ ] **Task 4: Old last work**",
    "  Files: d.mjs",
    "",
  ].join("\n");
  const replanned = [
    "# Plan",
    "",
    checkedOne,
    "",
    "- [ ] **Task 3: New open work**",
    "  Files: c.mjs, e.mjs",
    "",
    checkedTwo,
    "",
    "- [ ] **Task 4: New last work**",
    "  Files: f.mjs",
    "",
  ].join("\n");

  const merged = mergeReplan(plan, replanned).plan;

  assert.ok(merged.includes("**Task 3: New open work**"), "the first unchecked task is the re-planned one");
  assert.ok(merged.includes("**Task 4: New last work**"), "the second unchecked task is the re-planned one");
  assert.ok(!merged.includes("Old open work") && !merged.includes("Old last work"), "the old unchecked tasks are gone");
  const titles = merged.split("\n").filter((l) => l.startsWith("- [")).map((l) => /Task (\d+)/.exec(l)[1]);
  assert.deepEqual(titles, ["1", "3", "2", "4"], "checked tasks keep their position and order among the tasks");
});

test("pr-lines-kept", async () => {
  const { mergeReplan } = await import("../../shared-node/replan.mjs");
  const plan = [
    "# Plan",
    "",
    "### TB1: Parse units",
    "",
    "#### PR: Parse the unit headings",
    "",
    "- [x] **Task 1: Finished work**",
    "  Files: a.mjs",
    "",
    "#### PR: Write the unit branches",
    "",
    "- [ ] **Task 2: Old open work**",
    "  Files: b.mjs",
    "",
  ].join("\n");
  const replanned = [
    "# Plan",
    "",
    "### TB1: Parse units",
    "",
    "- [x] **Task 1: Finished work**",
    "  Files: a.mjs",
    "",
    "- [ ] **Task 2: New open work**",
    "  Files: b.mjs, c.mjs",
    "",
  ].join("\n");

  const lines = mergeReplan(plan, replanned).plan.split("\n");

  const first = lines.indexOf("#### PR: Parse the unit headings");
  const second = lines.indexOf("#### PR: Write the unit branches");
  assert.ok(first > lines.indexOf("### TB1: Parse units"), "the first PR heading is kept under its unit heading");
  assert.ok(first < lines.indexOf("- [x] **Task 1: Finished work**"), "the first PR heading stays before its task");
  assert.ok(second > lines.indexOf("- [x] **Task 1: Finished work**"), "the second PR heading stays after the first group's task");
  assert.ok(second < lines.indexOf("- [ ] **Task 2: New open work**"), "the second PR heading stays before its re-planned task");
});

test("replan-tries-to-change-checked-task", async () => {
  const { mergeReplan } = await import("../../shared-node/replan.mjs");
  const checkedOne = ["- [x] **Task 1: Finished work**", "  Files: a.mjs"].join("\n");
  const checkedTwo = ["- [x] **Task 2: Also finished**", "  Files: b.mjs"].join("\n");
  const plan = ["# Plan", "", checkedOne, "", checkedTwo, "", "- [ ] **Task 3: Old open work**", "  Files: c.mjs", ""].join("\n");
  const replanned = [
    "# Plan",
    "",
    "- [x] **Task 1: Finished work, rewritten**",
    "  Files: z.mjs",
    "",
    "- [ ] **Task 3: New open work**",
    "  Files: c.mjs, e.mjs",
    "",
  ].join("\n");

  const merged = mergeReplan(plan, replanned);

  assert.ok(merged.plan.includes(checkedOne), "the edited checked task is back as the original");
  assert.ok(!merged.plan.includes("rewritten"), "the edit to the checked task is discarded");
  assert.ok(merged.plan.includes(checkedTwo), "the dropped checked task is kept from the original");
  assert.ok(merged.plan.includes("**Task 3: New open work**"), "the unchecked task is still the re-planned one");
  assert.ok(Array.isArray(merged.notes) && merged.notes.length >= 2, "a note is reported for each discarded change instead of stopping");
  assert.ok(merged.notes.some((n) => n.includes("Task 1")), "a note names the edited checked task");
  assert.ok(merged.notes.some((n) => n.includes("Task 2")), "a note names the dropped checked task");
});

test("replan-keeps-unnumbered-and-duplicate-titled-checked-tasks", async () => {
  const { mergeReplan } = await import("../../shared-node/replan.mjs");
  const setupA = ["- [x] Set up the repo", "  Files: a.mjs"].join("\n");
  const setupB = ["- [x] Set up the repo", "  Files: b.mjs"].join("\n");
  const plan = ["# Plan", "", setupA, "", setupB, "", "- [ ] **Task 3: Old open work**", "  Files: c.mjs", ""].join("\n");
  const replanned = [
    "# Plan",
    "",
    "- [x] Set up the repo",
    "  Files: z1.mjs",
    "",
    "- [x] Set up the repo",
    "  Files: z2.mjs",
    "",
    "- [ ] **Task 3: New open work**",
    "  Files: c.mjs, e.mjs",
    "",
  ].join("\n");

  const merged = mergeReplan(plan, replanned);

  assert.ok(merged.plan.includes(setupA), "the first unnumbered checked task is back as the original");
  assert.ok(merged.plan.includes(setupB), "the second task with the same title is back as its own original");
  const at = (text) => merged.plan.indexOf(text);
  assert.ok(at(setupA) < at(setupB) && at(setupB) < at("- [ ] **Task 3: New open work**"), "the checked tasks keep their order, before the open task");
  assert.ok(!merged.plan.includes("z1.mjs") &&!merged.plan.includes("z2.mjs"), "the edits to both checked tasks are discarded");
  assert.ok(merged.plan.includes("**Task 3: New open work**"), "the unchecked task is still the re-planned one");
  assert.equal(merged.notes.length, 2, "one note for each discarded edit, none for a dropped task");
});

test("replan-all-checked", async () => {
  const { mergeReplan } = await import("../../shared-node/replan.mjs");
  const plan = [
    "# Plan",
    "",
    "#### PR: Finish everything",
    "",
    "- [x] **Task 1: Finished work**",
    "  Files: a.mjs",
    "",
    "- [X] **Task 2: Also finished**",
    "  Files: b.mjs",
    "",
  ].join("\n");
  const replanned = [
    "# Plan",
    "",
    "- [x] **Task 1: Finished work**",
    "  Files: a.mjs",
    "",
    "- [X] **Task 2: Also finished**",
    "  Files: b.mjs",
    "",
    "- [ ] **Task 3: Invented open work**",
    "  Files: c.mjs",
    "",
  ].join("\n");

  const merged = mergeReplan(plan, replanned);

  assert.equal(merged.plan, plan, "with every task checked there is nothing to rewrite, so the plan is returned unchanged");
});

test("edge-16-unnumbered-checked-keyed-by-ordinal", async () => {
  const { mergeReplan } = await import("../../shared-node/replan.mjs");
  const setup = ["- [x] Set up the repo", "  Files: a.mjs"].join("\n");
  const numbered = ["- [x] **Task 2: Numbered finished work**", "  Files: n.mjs"].join("\n");
  const docs = ["- [x] Write the docs", "  Files: b.mjs"].join("\n");
  const plan = ["# Plan", "", setup, "", numbered, "", docs, "", "- [ ] **Task 3: Old open work**", "  Files: c.mjs", ""].join("\n");
  const replanned = [
    "# Plan",
    "",
    setup,
    "",
    numbered,
    "",
    "- [x] Write the documentation, retitled",
    "  Files: z.mjs",
    "",
    "- [ ] **Task 3: New open work**",
    "  Files: c.mjs, e.mjs",
    "",
  ].join("\n");

  const merged = mergeReplan(plan, replanned);

  assert.ok(merged.plan.includes(docs), "the retitled unnumbered checked task is back as its original, matched by its ordinal");
  assert.ok(!merged.plan.includes("retitled") && !merged.plan.includes("z.mjs"), "the edit to the retitled checked task is discarded");
  assert.equal(merged.plan.split("Write the docs").length - 1, 1, "the original is present once, not re-inserted as a dropped task next to the edit");
  assert.ok(merged.plan.includes(setup) && merged.plan.includes(numbered), "the other checked tasks are untouched");
  assert.ok(merged.plan.includes("**Task 3: New open work**"), "the unchecked task is still the re-planned one");
  assert.equal(merged.notes.length, 1, "one note for the discarded edit, none for a dropped task");
});

test("replan-open-unnumbered-task-does-not-shift-checked-ordinal", async () => {
  const { mergeReplan } = await import("../../shared-node/replan.mjs");
  const docs = ["- [x] Write the docs", "  Files: b.mjs"].join("\n");
  const plan = ["# Plan", "", "- [ ] Set up the repo", "  Files: a.mjs", "", docs, "", ""].join("\n");
  const replanned = [
    "# Plan",
    "",
    "- [x] Set up the repo",
    "  Files: a.mjs",
    "",
    "- [x] Write the documentation, retitled",
    "  Files: z.mjs",
    "",
  ].join("\n");

  const merged = mergeReplan(plan, replanned);

  assert.ok(merged.plan.includes(docs), "the retitled checked task is back as its original, matched after the open unnumbered task before it");
  assert.ok(!merged.plan.includes("retitled") && !merged.plan.includes("z.mjs"), "the edit to the checked task is discarded");
  assert.equal(merged.plan.split("Write the docs").length - 1, 1, "the original is present once, not re-inserted as a dropped task");
  assert.ok(merged.plan.includes("- [x] Set up the repo"), "the re-planned task that was open stays as the re-plan wrote it");
  assert.equal(merged.notes.length, 1, "one note for the discarded edit, none for a dropped task");
});

test("edge-17-line-text-keys-pair-retitled-tasks-when-counts-match", async () => {
  const { mergeReplan } = await import("../../shared-node/replan.mjs");
  const setup = ["- [x] Set up the repo", "  Files: a.mjs"].join("\n");
  const docs = ["- [x] Write the docs", "  Files: b.mjs"].join("\n");
  const ship = ["- [x] Ship it", "  Files: c.mjs"].join("\n");
  const open = ["- [ ] **Task 9: Old open work**", "  Files: o.mjs"].join("\n");
  const at = (plan, text) => plan.indexOf(text);

  // Counts match: the re-plan reordered two unchanged tasks and retitled the third, so only the retitled one is an edit.
  const reordered = mergeReplan(
    ["# Plan", "", setup, "", docs, "", ship, "", open, ""].join("\n"),
    ["# Plan", "", ship, "", setup, "", "- [x] Write the documentation, retitled", "  Files: z.mjs", "", "- [ ] **Task 9: New open work**", "  Files: o.mjs", ""].join("\n"),
  );

  assert.ok(reordered.plan.includes(docs), "the retitled checked task is paired with the one original left over, and is back as that original");
  assert.ok(!reordered.plan.includes("retitled") && !reordered.plan.includes("z.mjs"), "the edit to the retitled task is discarded");
  assert.equal(reordered.plan.split("Write the docs").length - 1, 1, "the original is present once, not re-inserted as a dropped task");
  assert.ok(at(reordered.plan, ship) < at(reordered.plan, setup), "tasks matched by their line text keep the order the re-plan gave them");
  assert.equal(reordered.notes.length, 1, "one note, for the retitled task only: the tasks matched by line text are not edits");

  // Counts differ: the re-plan dropped the middle task, which comes back right after its predecessor.
  const dropped = mergeReplan(
    ["# Plan", "", setup, "", docs, "", ship, "", open, ""].join("\n"),
    ["# Plan", "", setup, "", ship, "", "- [ ] **Task 9: New open work**", "  Files: o.mjs", ""].join("\n"),
  );

  assert.ok(dropped.plan.includes(docs), "the dropped unnumbered checked task is kept");
  assert.ok(at(dropped.plan, setup) < at(dropped.plan, docs) && at(dropped.plan, docs) < at(dropped.plan, ship), "the dropped task is anchored after its predecessor, before the task that followed it");
  assert.equal(dropped.notes.length, 1, "one note for the dropped task, none for the tasks matched by their line text");
});

test("edge-18-line-keys-primary-ordinal-fallback-for-unmatched", async () => {
  const { mergeReplan } = await import("../../shared-node/replan.mjs");
  const docs = ["- [x] Write the docs", "  Files: b.mjs"].join("\n");
  const setup = ["- [x] Set up the repo", "  Files: a.mjs"].join("\n");
  const ship = ["- [x] Ship it", "  Files: c.mjs"].join("\n");
  const plan = ["# Plan", "", docs, "", setup, "", ship, "", "- [ ] **Task 9: Old open work**", "  Files: o.mjs", ""].join("\n");
  // The unmatched task moves from first to last in the re-plan: its ordinal among the unmatched ones stays 1, whatever the matched ones around it.
  const replanned = ["# Plan", "", setup, "", ship, "", "- [x] Write the documentation, retitled", "  Files: z.mjs", "", "- [ ] **Task 9: New open work**", "  Files: o.mjs", ""].join("\n");

  const merged = mergeReplan(plan, replanned);

  assert.ok(merged.plan.includes(docs), "the unmatched retitled task is back as its original, paired by its ordinal among the unmatched tasks only");
  assert.ok(!merged.plan.includes("retitled") && !merged.plan.includes("z.mjs"), "the edit to the unmatched task is discarded");
  assert.equal(merged.plan.split("Write the docs").length - 1, 1, "the original is present once, not re-inserted as a dropped task");
  assert.ok(merged.plan.indexOf(setup) < merged.plan.indexOf(ship), "the tasks matched by their line text keep the order the re-plan gave them");
  assert.equal(merged.notes.length, 1, "one note, for the unmatched task only: the tasks matched by line text are not edits");
});
