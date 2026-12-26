// A unit's human step is asked only once the units before it are done (live, 2026-12-26): /pb-questions asked for the last
// unit's "Cut the release branch" while six earlier units were still parked, since the plan had no Depends on lines and
// the rule followed only those. With no Depends on lines in the plan, every earlier unit comes first; a unit that promotes,
// merges to main or releases waits for every other unit, whatever the plan declares. One rule, read by the parked units'
// asks, pb plan next and the plan base's landing.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { humanStepWaitWords, promotesToMain, unitsBeforeHumanStep, unitsBeforePromotion } from "../../shared-node/human-step.mjs";
import { parkedRoute, parkedWait } from "../../shared-node/parked-view.mjs";
import { parsePlan } from "../../shared-node/plan.mjs";
import { baseStep } from "../../shared-node/plan-base.mjs";
import { makeRepo, pb, writePlan } from "./cli-repo-fixture.mjs";
import { pbJson } from "./pb-json.mjs";

const unit = (heading, box, task, extra = []) => [`### ${heading}`, "", ...extra, `- [${box}] **${task}**`, ""];
const NO_DEPENDS = [
  "## Tasks", "",
  ...unit("U1: Storage — rows are kept", " ", "Task 120: store rows"),
  ...unit("U2: Search — rows are found", "x", "Task 130: find rows"),
  ...unit("U3: Export — rows leave as CSV", " ", "Task 134: export rows"),
  ...unit("U4: Promotion to main — main gains the work", " ", "Task 135: [HUMAN] Cut the release branch"),
  ...unit("U5: Import — rows arrive from CSV", " ", "Task 140: import rows"),
].join("\n");
const unitsOf = (text) => parsePlan(text).units;
const PROMOTION = "U4: Promotion to main — main gains the work";
const ticked = (text, ...numbers) => numbers.reduce((at, n) => at.replace(`- [ ] **Task ${n}:`, `- [x] **Task ${n}:`), text);
const PLAIN = NO_DEPENDS.replace(PROMOTION, "U4: Docs").replace("Cut the release branch", "Write the notes");

test("with no Depends on lines, a unit's human step waits for every earlier unit not done, parked ones too", () => {
  const before = unitsBeforeHumanStep(unitsOf(PLAIN), "U4: Docs", { parked: ["U2: Search — rows are found"] });

  assert.deepEqual(before, ["U1: Storage — rows are kept", "U2: Search — rows are found", "U3: Export — rows leave as CSV"]);
});

test("a plain [HUMAN] unit in a plan with no Depends on lines waits only for earlier units, never later ones", () => {
  const text = PLAIN.replace("Task 140: import rows", "Task 140: [HUMAN] Pick a tool");

  assert.deepEqual(unitsBeforeHumanStep(unitsOf(text), "U4: Docs"), ["U1: Storage — rows are kept", "U3: Export — rows leave as CSV"]);
  assert.deepEqual(unitsBeforeHumanStep(unitsOf(text), "U1: Storage — rows are kept"), []);
});

test("in a plan with Depends on lines, a plain unit waits only for its chain", () => {
  const text = ["## Tasks", "", ...unit("T1: one", " ", "Task 1: a"), ...unit("T2: two", " ", "Task 2: b"), ...unit("T3: three", " ", "Task 3: [HUMAN] Check it", ["Depends on: T2: two", ""])].join("\n");

  assert.deepEqual(unitsBeforeHumanStep(unitsOf(text), "T3: three"), ["T2: two"]);
});

test("a unit that promotes, merges to main or releases waits for every other unit, later ones and declared chains alike", () => {
  const text = ["## Tasks", "", ...unit("T1: one", " ", "Task 1: a"), ...unit("T2: Ship", " ", "Task 2: [HUMAN] Cut the release", ["Depends on: T1: one", ""]), ...unit("T3: three", " ", "Task 3: c")].join("\n");

  assert.deepEqual(unitsBeforeHumanStep(unitsOf(text), "T2: Ship"), ["T1: one", "T3: three"]);
  assert.deepEqual(unitsBeforeHumanStep(unitsOf(NO_DEPENDS), PROMOTION), ["U1: Storage — rows are kept", "U3: Export — rows leave as CSV", "U5: Import — rows arrive from CSV"]);
});

test("what promotes: a unit or human task that merges, lands or promotes into main, or releases; not one that only reads main", () => {
  const planUnit = (name, title, body = "") => ({ unit: name, tasks: [{ title, checked: false, human: true, body }] });

  assert.equal(promotesToMain(planUnit(PROMOTION, "Task 135: [HUMAN] Cut the release branch")), true);
  assert.equal(promotesToMain(planUnit("T9: Done", "Task 9: [HUMAN] Merge the integration branch into main")), true);
  assert.equal(promotesToMain(planUnit("T9: Done", "Task 9: [HUMAN] Tag the release")), true);
  assert.equal(promotesToMain(planUnit("T9: Done", "Task 9: [HUMAN] Merge it", "Merge it into trunk."), { mainBranches: ["trunk"] }), true);
  assert.equal(promotesToMain(planUnit("T9: Probes", "Task 9: [HUMAN] Run the probe by hand")), false);
  assert.equal(promotesToMain(planUnit("T9: Probes", "Task 9: [HUMAN] Merge main into the branch")), false);
  assert.equal(promotesToMain(planUnit("T9: Notes", "Task 9: [HUMAN] Write the release notes")), false);
});

test("the wait reads short: the first unit's id and how many more", () => {
  assert.equal(humanStepWaitWords(["U2: Search — rows are found"]), "waits for U2 before its human step");
  assert.equal(humanStepWaitWords(["U2: Search", "U3: Export"]), "waits for U2 and 1 more before its human step");
  assert.equal(humanStepWaitWords(["U2: Search", "a", "b", "c", "d", "e"]), "waits for U2 and 5 more before its human step");
  assert.equal(humanStepWaitWords(["Solo port"]), "waits for Solo port before its human step");
});

test("everything left before a promotion: every unit not done, parked or with a task left", () => {
  assert.deepEqual(unitsBeforePromotion(unitsOf(NO_DEPENDS), { parked: ["U2: Search — rows are found"] }), ["U1: Storage — rows are kept", "U2: Search — rows are found", "U3: Export — rows leave as CSV", PROMOTION, "U5: Import — rows arrive from CSV"]);
});

const humanTask = { id: "004-u4", unit: PROMOTION, kind: "human-task", branch: null, why: 'its first task, "Task 135: [HUMAN] Cut the release branch", is a human task' };

test("the last unit's human step is not asked while earlier units are parked: it waits quietly, saying for what", () => {
  const context = { planText: ticked(NO_DEPENDS, 120, 134, 140), parked: ["U1: Storage — rows are kept", "U2: Search — rows are found", "U3: Export — rows leave as CSV", "U5: Import — rows arrive from CSV"] };

  assert.equal(parkedWait(humanTask, null, context), null);
  const route = parkedRoute(humanTask, null, context);
  assert.equal(route.route, "later");
  assert.match(route.why, /waits for U1 and 3 more before its human step/);
});

test("once every other unit is done, the promotion's human step is asked", () => {
  const done = ticked(NO_DEPENDS, 120, 134, 140);

  assert.notEqual(parkedWait(humanTask, null, { planText: done, parked: [] }), null);
});

test("the plan base lands only once every unit is done: a parked unit holds the landing back", () => {
  const facts = { codeLeft: 0, onRemote: true, ahead: true, landed: false };

  assert.equal(baseStep({ ...facts, unitsLeft: 1 }), null);
  assert.equal(baseStep({ ...facts, unitsLeft: 0 }), "land");
  assert.equal(baseStep(facts), "land");
});

test("pb plan next at the last unit's human step, with an earlier unit parked, queues it quietly instead of asking", () => {
  const repo = makeRepo({ openTask: false });
  writePlan(repo, ["## Tasks", "", ...unit("T1: one", " ", "Task 1: a"), ...unit("T2: Promotion to main", " ", "Task 2: [HUMAN] Cut the release branch")].join("\n"));
  const parked = join(repo.dir, ".pairingbuddy", "parked", "001-t1-one");
  mkdirSync(parked, { recursive: true });
  writeFileSync(join(parked, "parked.json"), JSON.stringify({ unit: "T1: one", plan: "docs/plan.md", branch: "t1", kind: "decision", why: "it waits for the human at G:task-end", place: 1, parkedAt: "2026-12-26T00:00:00.000Z" }));

  const { code, stdout, stderr } = pb(repo, "plan", "next", "docs/plan.md");

  assert.equal(code, 0, `${stdout}${stderr}`);
  const out = pbJson(stdout);
  assert.equal(out.next, null);
  assert.equal(out.later.unit, "T2: Promotion to main");
  assert.equal(out.later.says, "waits for T1 before its human step");
  const status = pbJson(pb(repo, "status", "--action").stdout);
  assert.doesNotMatch(status.action, /Cut the release branch|T2: Promotion/);
});
