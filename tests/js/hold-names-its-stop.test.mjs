// A hold names what it waits on, always (progress rule 3: one answer). Live, 2027-01-02: right after pb publish opened a
// pull request, pb status --action said "0 units wait on the human, and nothing else in the plan can go on without them: .
// Nothing was pushed.": an empty list, a claim status cannot know, and the real stop, the one pb plan next stopped on,
// never named. When no parked unit waits and the plan has no next task, the one reason is the plan's own stop, in the
// words pb plan next gives it, or the plan is done. Status says only what it knows: no hold of its says what was pushed.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parkingAction, stepAction } from "../../shared-node/park-route.mjs";

const unit = (heading, box, task, extra = []) => [`### ${heading}`, "", ...extra, `- [${box}] **${task}**`, ""];

// A plan whose first unit, "Orders", waits on a [HUMAN] task nobody opened, and whose last, "Widget", promotes to main with
// a [HUMAN] task of its own, parked for later: it waits on Orders, so nobody is asked for it yet.
function ordersRepo() {
  const dir = mkdtempSync(join(tmpdir(), "hold-stop-"));
  mkdirSync(join(dir, "docs"), { recursive: true });
  writeFileSync(join(dir, "docs", "plan.md"), ["## Tasks", "", ...unit("Orders", " ", "Task 1: [HUMAN] Check the orders export"), ...unit("Widget", " ", "Task 2: [HUMAN] Cut the widget release", ["Promotes: main", ""])].join("\n"));
  const parked = join(dir, ".pairingbuddy", "parked", "001-widget");
  mkdirSync(parked, { recursive: true });
  writeFileSync(join(parked, "parked.json"), JSON.stringify({ id: "001-widget", unit: "Widget", plan: "docs/plan.md", kind: "human-task", why: 'its first task, "Task 2: [HUMAN] Cut the widget release", is a human task', place: 1, parkedAt: "2027-01-02T00:00:00.000Z" }));
  return dir;
}

test("no parked unit waits and the plan stops: status names the plan's stop, never an empty list or a count of 0", () => {
  const said = parkingAction(ordersRepo(), null, null, { auto: false });

  assert.equal(said.holds, true);
  assert.match(said.action, /unit "Orders"'s next task "Task 1: \[HUMAN\] Check the orders export" is a human task/);
  assert.doesNotMatch(said.action, /\b0 units\b|: \./);
});

test("no parked unit waits and the plan is done: status says the plan is done, not a hold on the human", () => {
  const facts = { active: null, entries: [{ id: "001-widget", unit: "Widget", waiting: false, later: true }], planNext: null, planStop: null, plan: "docs/plan.md", skipped: [] };

  const said = stepAction(mkdtempSync(join(tmpdir(), "hold-done-")), null, { do: "wait", waiting: [] }, facts);

  assert.match(said.action, /The plan docs\/plan\.md is done/);
  assert.doesNotMatch(said.action, /on the human|\b0 units\b|: \./);
});

test("the units a hold names and the count it gives come from one list", () => {
  const facts = { active: null, entries: [{ id: "001-orders", unit: "Orders", waiting: true, why: "it waits for the human at G:publish" }, { id: "002-widget", unit: "Widget", waiting: false, later: true }], planNext: null, planStop: null, plan: "docs/plan.md", skipped: ["Invoices"] };

  const said = stepAction(mkdtempSync(join(tmpdir(), "hold-list-")), null, { do: "wait", waiting: ["001-orders"] }, facts);

  assert.match(said.action, /^2 units wait on the human, and nothing else in the plan can go on without them: "Orders" \(it waits for the human at G:publish\), "Invoices" \(set aside by a skip\)\./);
});

test("no status hold claims what was pushed: only pb publish, which pushes, says so", () => {
  for (const file of ["park-route.mjs", "next-action.mjs", "next-unit.mjs", "auto-route.mjs"]) {
    assert.doesNotMatch(readFileSync(new URL(`../../shared-node/${file}`, import.meta.url), "utf8"), /Nothing was pushed/, file);
  }
});
