// In auto mode pb never waits on the human mid-plan (ARCHITECTURE.md, Guardrail principles 2 and 4). A unit set aside on a
// refusal or a loop whose retries brought nothing new is settled by pb itself once nothing else can move: it keeps the
// unit's green work (up to its newest commit with a green full suite), names the open part as a doubt pb decided, so the draft pull request lists it, and
// lets the draft publish. A unit with no green work cannot publish: pb records it as a doubt pb status shows and goes on.
// Outside auto nothing changes: the unit waits for the human.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { headOf } from "../../shared-node/checkpoint.mjs";
import { readLedger, updateLedger } from "../../shared-node/ledger.mjs";
import { parkingStep } from "../../shared-node/parking.mjs";
import { entryFacts, parkedEntries, parkedLedgerPath, parkedRefusalPath, settledEntries } from "../../shared-node/parked.mjs";
import { parkedRoute, parkedWait } from "../../shared-node/parked-view.mjs";
import { parsePlan } from "../../shared-node/plan.mjs";
import { liftedParks, withSkipped } from "../../shared-node/plan-boxes.mjs";
import { makeRepo, pb, pbWithEnv } from "./cli-repo-fixture.mjs";
import { recordDraft } from "../../shared-node/drafts.mjs";
import { evalGate, git, readUnitRecord } from "./publish-fixture.mjs";
import { changeUnit, ledgerFile, planFile, publishRun, statusAction, withPlan } from "./publishable-unit-fixture.mjs";

const AUTO = { mode: "auto", source: "permission_mode" };
const DEFAULT = { mode: "default", source: "constant" };

// ---------- the rule, pure ----------

// A unit pb set aside on its own refusal, its one retry for that failure already taken (offered).
const refused = (over = {}) => ({ id: "001-export", unit: "Export", kind: "decision", held: true, selfFault: true, failure: "pb task end refused", failureKey: "refused", offered: ["failure:refused"], head: "abc1234", ...over });
const REFUSAL = { verb: "task end", message: "a test went missing", lines: ["pb human accept"], at: "2026-12-23T10:00:00.000Z" };
const ledgerOf = (policy) => ({ policy, stop: null, needsHuman: null });
// Its parked unit.json, with a task whose full suite passed at its head: green work to publish.
const GREEN = { tasks: [{ title: "Task A", headSha: "abc1234", fullSuite: { passed: true, head: "abc1234" } }] };

test("under auto, a unit set aside on a refusal whose retry brought nothing new is pb's to settle, not the human's", () => {
  assert.equal(parkedRoute(refused(), ledgerOf(AUTO), { refusal: REFUSAL, unit: GREEN })?.route, "settle");
  assert.equal(parkedWait(refused(), ledgerOf(AUTO), { refusal: REFUSAL, unit: GREEN }), null, "nobody is asked");
});

test("under auto, a unit set aside on a loop whose retry brought nothing new is pb's to settle", () => {
  const loop = refused({ failure: "pb named the same step on the same state 3 times", failureKey: "loop", offered: ["failure:loop"] });
  assert.equal(parkedRoute(loop, ledgerOf(AUTO), { unit: GREEN })?.route, "settle");
});

test("a unit whose own retry is still to come is retried first, never settled", () => {
  assert.equal(parkedRoute(refused({ offered: [] }), ledgerOf(AUTO), { refusal: REFUSAL })?.route, "retry-later");
});

test("outside auto, a unit set aside on a refusal waits for the human as before", () => {
  assert.equal(parkedRoute(refused(), ledgerOf(DEFAULT), { refusal: REFUSAL }), null);
  assert.notEqual(parkedWait(refused(), ledgerOf(DEFAULT), { refusal: REFUSAL }), null);
});

test("a stopped run and a gate's question are settled the same way (progress rule 4)", () => {
  assert.equal(parkedRoute(refused(), { ...ledgerOf(AUTO), stop: { code: "tests-red", reason: "red", seq: 1 } }, { unit: GREEN })?.route, "settle");
  assert.equal(parkedRoute(refused({ stopRecord: { code: "tests-red", reason: "red" } }), ledgerOf(AUTO), { unit: GREEN })?.route, "settle");
  assert.equal(parkedRoute(refused(), { ...ledgerOf(AUTO), needsHuman: { gate: "G:task-end", reason: "asked" } }, { auto: true, unit: GREEN })?.route, "settle");
});

const settling = (over = {}) => ({ id: "001-export", unit: "Export", kind: "decision", waiting: false, approved: false, needsWork: false, parent: null, settles: true, route: "settle", ...over });

test("a unit to settle goes first: before the plan's next unit and a unit's own retry (progress rule 4)", () => {
  assert.deepEqual(parkingStep({ active: null, entries: [settling()], planNext: { unit: "Import", chain: [] } }), { do: "switch", id: "001-export" });
  const retry = { ...settling({ id: "002-import", unit: "Import", settles: false, route: "retry-later" }), retryLater: true };
  assert.deepEqual(parkingStep({ active: null, entries: [settling(), retry], planNext: null }), { do: "switch", id: "001-export" });
  assert.deepEqual(parkingStep({ active: null, entries: [settling()], planNext: null }), { do: "switch", id: "001-export" });
});

test("a task pb set aside when it settled its unit reads as skipped, said as pb's with the inputs it parked on", () => {
  const plan = "## Tasks\n\n### Tracer 1\n\n#### PR: Export\n\n- [ ] **Task A2**\n";
  const text = withSkipped(plan, { path: "p.md", title: "Task A2" }, "a test went missing", { park: { inputs: "abc123", refs: ["widget", "main"] } });

  assert.match(text, /Skipped by pb: a test went missing \[inputs abc123 of widget main\]/);
  assert.equal(parsePlan(text).units[0].tasks[0].skipped, true);
});

// pb's own skip is a park, not a decision about the work: the task is owed again once anything that could have stopped it
// moved (Progress rule 3's inputs), and stays set aside while nothing did. The human's skip is final.
test("a task pb parked comes back once its inputs moved, stays while they did not, and the human's skip stays", () => {
  const plan = "## Tasks\n\n### Tracer 1\n\n#### PR: Orders\n\n- [ ] **Task B1**\n\n- [ ] **Task B2**\n\n- [ ] **Task B3**\n\n- [ ] **Task B4**\n";
  const at = (title) => ({ path: "p.md", title });
  const parked = withSkipped(withSkipped(plan, at("Task B1"), "red", { park: { inputs: "old", refs: ["orders"] } }), at("Task B2"), "red", { park: { inputs: "same", refs: ["orders", "main"] } });
  const older = parked.replace("- [ ] **Task B3**", "- [ ] **Task B3**\n  Skipped by pb: it settled the unit in auto mode: red");
  const text = withSkipped(older, at("Task B4"), "not wanted");
  const asked = [];

  const lifted = liftedParks(text, (refs) => (asked.push(refs), "same"));

  const skipped = Object.fromEntries(parsePlan(lifted).units[0].tasks.map(({ title, skipped }) => [title, skipped === true]));
  assert.deepEqual(skipped, { "Task B1": false, "Task B2": true, "Task B3": false, "Task B4": true });
  assert.deepEqual(asked, [["orders"], ["orders", "main"]], "each park is judged on its own refs");
  assert.equal(liftedParks(lifted, () => "same"), lifted, "nothing moved since: nothing comes back again");
});

// ---------- the CLI ----------

const PLAN_PATH = ".pairingbuddy/plan.md";
const PLAN = ["# Plan", "", "## Tasks", "", "### Tracer 1: Data", "", "#### PR: Export", "", "- [x] **Task A**", "", "  Add the export.", "", "- [ ] **Task A2**", "", "  Add the export's header.", "", "- [ ] **Task A3**", "", "  Add the export's footer.", ""].join("\n");

const json = (result) => {
  assert.equal(result.code, 0, `exit 0: ${result.stderr}${result.stdout}`);
  return JSON.parse(result.stdout);
};

// Export's Task A ended green; its run for Task A2 left a commit and was set aside on a refusal (or a loop) under auto, its
// one retry for that failure taken. green: false leaves the unit with no ended task, so no green work at all.
function setAside({ policy = AUTO, green = true, refusal = REFUSAL, plan = PLAN, stuck = "Task A2", beforeWip = () => {} } = {}) {
  const unit = publishRun({ approve: false });
  const { repo } = unit;
  withPlan(repo, plan);
  changeUnit(repo, { type: "chore", ...(green ? {} : { tasks: [], commits: [] }) });
  assert.equal(evalGate(repo).result, "needs-human");
  const greenHead = headOf(repo.dir);
  beforeWip(repo);
  writeFileSync(join(repo.dir, "half.txt"), "half done\n");
  git(repo, "add", "half.txt");
  git(repo, "commit", "-q", "-m", "wip: half of Task A2");
  const wip = headOf(repo.dir);
  updateLedger(ledgerFile(repo), (ledger) => ({ ...ledger, kind: "code", taskType: "new_feature", task: stuck, plan: { path: PLAN_PATH, title: stuck }, commits: [wip], needsHuman: { gate: "G:task-end", reason: "parked for the test", seq: ledger.seq + 1, question: { question: "Approve?", header: "Task end", options: [{ label: "approve", description: "" }], multiSelect: false } } }));
  const { parked: id } = json(pb(repo, "unit", "park"));
  // What pb unit park leaves under auto for a refusal past its retry: the hold is pb's own, the run has no question.
  updateLedger(parkedLedgerPath(repo.dir, id), (ledger) => ({ ...ledger, policy, needsHuman: null, stop: null }));
  const entryPath = join(repo.dir, ".pairingbuddy", "parked", id, "parked.json");
  const entry = JSON.parse(readFileSync(entryPath, "utf8"));
  writeFileSync(entryPath, JSON.stringify({ ...entry, held: true, selfFault: true, failure: "pb task end refused: a test went missing", failureKey: "refused", offered: ["failure:refused"], why: "pb task end refused" }));
  if (refusal !== null) writeFileSync(parkedRefusalPath(repo.dir, id), JSON.stringify(refusal));
  return { ...unit, id, greenHead, wip };
}

const planText = (repo) => readFileSync(planFile(repo), "utf8");

test("pb status --action under auto takes a unit set aside on a refusal up to settle it, not to /pb-questions", () => {
  const { repo, id } = setAside();

  const action = statusAction(repo);

  assert.match(action, new RegExp(`unit switch ${id}\\b`), action);
  assert.doesNotMatch(action, /pb-questions/);
});

test("settling keeps the unit's green work, names the open part as a doubt pb decided, and goes on to publish it", () => {
  const { repo, id, branch, greenHead, wip } = setAside();

  const said = json(pb(repo, "unit", "switch", id));

  assert.equal(said.settled?.as, "publish", JSON.stringify(said));
  assert.equal(git(repo, "rev-parse", "HEAD"), greenHead, "the branch holds its green work only");
  assert.equal(git(repo, "branch", "--show-current"), branch);
  assert.equal(git(repo, "rev-parse", said.settled.keptAt), wip, "the open part is kept under a ref, never lost");
  assert.equal(existsSync(join(repo.dir, ".pairingbuddy", "run", "task")), false, "the stuck run is ended");
  const doubt = readUnitRecord(repo).questions.at(-1);
  assert.equal(doubt.answeredBy, "pb");
  assert.match(doubt.ambiguity, /Task A2/);
  assert.match(doubt.ambiguity, /a test went missing|refused/);
  assert.match(doubt.ambiguity, /takes it up again on the draft's branch once its build, the config, the guidance or the unit's base moves/);
  assert.match(planText(repo), /- \[ \] \*\*Task A2\*\*\n\s+Skipped by pb:/);
  assert.match(planText(repo), /- \[ \] \*\*Task A3\*\*\n\s+Skipped by pb:/);
  assert.equal(parkedEntries(repo.dir).length, 0);
  assert.match(statusAction(repo), /run open --kind publish/);
});

// Live: pb task end refused the rework's fixes as unbacked (no change behind them), so no task ended at its commits, yet the
// round's full suite passed at its HEAD. Settling keeps that green work; only what came past a green commit is set aside.
test("settling keeps the commits a green full suite ran on, though no task ended at them", () => {
  const { repo, id, wip } = setAside();
  updateLedger(parkedLedgerPath(repo.dir, id), (ledger) => ({ ...ledger, tests: { ...ledger.tests, full: { passed: true, head: wip, tree: git(repo, "rev-parse", `${wip}^{tree}`) } } }));

  const said = json(pb(repo, "unit", "switch", id));

  assert.equal(said.settled?.as, "publish", JSON.stringify(said));
  assert.equal(said.settled.at, wip);
  assert.equal(git(repo, "rev-parse", "HEAD"), wip, "the green rework stays on the branch");
  assert.equal(said.settled.keptAt, undefined, "nothing green is set aside");
});

// Live: orders, stacked on widget, merged widget's new tip in, mended the conflicts, then committed a fix, and was settled
// back to its newest green commit, before the merge: the merge and the mend were lost while the unit still named widget its
// base. Taking the base in is not the unit's work (Progress rule 4): settling keeps the merge and its mend, and only the red
// fix goes to the rollback ref.
test("settling never rolls back under the base merge and its mend; only the red work after them is set aside", () => {
  let merge, mend;
  const { repo, id, wip } = setAside({
    beforeWip: (repo) => {
      const { base, branch, tasks } = readUnitRecord(repo);
      git(repo, "checkout", "-q", base);
      writeFileSync(join(repo.dir, "widget.txt"), "widget tip\n");
      git(repo, "add", "widget.txt");
      git(repo, "commit", "-q", "-m", "widget: new tip");
      const widgetTip = headOf(repo.dir);
      git(repo, "checkout", "-q", branch);
      git(repo, "merge", "-q", "--no-ff", "-m", "Merge widget into orders", base);
      merge = headOf(repo.dir);
      writeFileSync(join(repo.dir, "orders.txt"), "orders mended\n");
      git(repo, "add", "orders.txt");
      git(repo, "commit", "-q", "-m", "mend: resolve the merge of widget");
      mend = headOf(repo.dir);
      changeUnit(repo, { baseSha: widgetTip, tasks: [...tasks, { title: `Mend 1 in Export: resolve the conflicts the merge of ${base} left at ${merge.slice(0, 7)}`, headSha: mend, fullSuite: { passed: false, head: mend } }] });
    },
  });

  const said = json(pb(repo, "unit", "switch", id));

  assert.equal(said.settled?.as, "publish", JSON.stringify(said));
  assert.equal(git(repo, "rev-parse", "HEAD"), mend, "the merge and its mend stay on the branch");
  assert.equal(git(repo, "merge-base", "--is-ancestor", merge, "HEAD"), "");
  assert.equal(git(repo, "rev-parse", said.settled.keptAt), wip, "only the red fix is set aside");
});

test("a task pb set aside settling its unit comes back at pb plan next once pb's build changed, and not before", () => {
  const { repo, id } = setAside();
  assert.equal(json(pb(repo, "unit", "switch", id)).settled?.as, "publish");

  assert.match(pb(repo, "plan", "next", PLAN_PATH).stderr, /done but not published/, "nothing moved: the tasks stay set aside");
  const said = json(pbWithEnv(repo, { PB_BUILD: "another-build" }, "plan", "next", PLAN_PATH));

  assert.equal(said.next?.title, "Task A2", JSON.stringify(said));
  assert.doesNotMatch(planText(repo), /Skipped by pb:/);
});

// Live: pb unit switch settled a unit and set its Rework tasks aside, pb run open --kind publish opened, and pb plan next
// ended that publish run naming the first Rework again, so the switch and plan next went in circles and the draft never
// went out. One answer to what the unit still has to do (Progress rule 3): the plan as its parks read now, for the settle,
// the publish and plan next alike. A set-aside ends only when its inputs move, and then for all three at once.
const ORDERS_PLAN = ["# Plan", "", "## Tasks", "", "### Tracer 1: Data", "", "#### PR: Export", "", "- [x] **Task A**", "", "  Add the orders export.", "", "- [ ] **Rework 2 in Export: orders header**", "", "  Name the orders columns.", "", "- [ ] **Rework 3 in Export: orders footer**", "", "  Total the orders.", ""].join("\n");
const REWORK_2 = "Rework 2 in Export: orders header";

test("after a settle plan next names no task it set aside and the publish goes on; a moved build brings them back for all", () => {
  const { repo, id } = setAside({ plan: ORDERS_PLAN, stuck: REWORK_2 });
  assert.deepEqual(json(pb(repo, "unit", "switch", id)).settled?.skipped, [REWORK_2, "Rework 3 in Export: orders footer"]);

  assert.equal(json(pb(repo, "run", "open", "--kind", "publish")).kind, "publish");
  assert.equal(json(pb(repo, "plan", "next", PLAN_PATH)).next, null, "the open part stays aside while nothing moved");
  json(pb(repo, "run", "end"));

  const opened = pbWithEnv(repo, { PB_BUILD: "another-build" }, "run", "open", "--kind", "publish");
  assert.notEqual(opened.code, 0, "a publish run never opens on work plan next names");
  assert.match(opened.stderr + opened.stdout, /tasks not done yet: Rework 2 in Export: orders header, Rework 3/);
  assert.equal(json(pbWithEnv(repo, { PB_BUILD: "another-build" }, "plan", "next", PLAN_PATH)).next?.title, REWORK_2);
});

test("a settle sets aside again, on the inputs of now, a task an earlier park set aside on inputs that moved since", () => {
  const stale = ORDERS_PLAN.replace("- [ ] **Rework 3 in Export: orders footer**", "- [ ] **Rework 3 in Export: orders footer**\n  Skipped by pb: it settled the unit in auto mode: red [inputs 0ld of main]");
  const { repo, id } = setAside({ plan: stale, stuck: REWORK_2 });

  assert.deepEqual(json(pb(repo, "unit", "switch", id)).settled?.skipped, [REWORK_2, "Rework 3 in Export: orders footer"]);

  assert.doesNotMatch(planText(repo), /inputs 0ld/);
  assert.equal(json(pb(repo, "run", "open", "--kind", "publish")).kind, "publish");
  assert.equal(json(pb(repo, "plan", "next", PLAN_PATH)).next, null, "plan next takes up no task the settle set aside");
});

// A task owed again in a unit already out as a draft is built on the draft's branch, as a rework of a draft is: a fix unit
// on its pull request, never a new unit for it.
test("a task owed again in a drafted unit is built as a fix on the draft's branch, and waits while a unit of it is parked", () => {
  const repo = makeRepo({ openTask: false });
  const { plan } = json(pb(repo, "plan", "new", "Widgets"));
  const url = "https://example.test/pull/7";
  writeFileSync(join(repo.dir, plan), ["## Tasks", "", "### Tracer 1: Widgets", "", "#### PR: Widget", "", `PR: ${url}`, "", "- [x] **Task W1**", "", "- [ ] **Task W2**", "  Skipped by pb: it settled the unit in auto mode: the suite was red", ""].join("\n"));
  recordDraft(repo.dir, { unit: "Widget", url, branch: "feat/widget" });

  const action = statusAction(repo);

  assert.match(action, /git switch feat\/widget, then .*unit fix, then .*plan next .*plans\/widgets\/plan\.md/, action);
  assert.match(readFileSync(join(repo.dir, plan), "utf8"), /- \[ \] \*\*Task W2\*\*\n$/, "an older pb's park has moved: the task is owed again");
  mkdirSync(join(repo.dir, ".pairingbuddy", "parked", "001-widget"), { recursive: true });
  writeFileSync(join(repo.dir, ".pairingbuddy", "parked", "001-widget", "parked.json"), JSON.stringify({ id: "001-widget", unit: null, branch: "feat/widget", kind: "decision" }));
  assert.doesNotMatch(statusAction(repo), /git switch feat\/widget/, "a fix that stopped waits on its doubt, never opened again");
});

test("a loop is settled the same way", () => {
  const { repo, id, greenHead } = setAside({ refusal: null });

  const said = json(pb(repo, "unit", "switch", id));

  assert.equal(said.settled?.as, "publish", JSON.stringify(said));
  assert.equal(git(repo, "rev-parse", "HEAD"), greenHead);
});

test("a unit with no green work stays parked with its doubt: pb takes it up for no settle (progress rule 4)", () => {
  const { repo, id, branch, wip } = setAside({ green: false });

  assert.doesNotMatch(statusAction(repo), new RegExp(`unit switch ${id}\\b`));
  assert.equal(entryFacts(repo.dir, parkedEntries(repo.dir)[0], null, { auto: true }).settles, undefined);
  assert.equal(git(repo, "rev-parse", `refs/heads/${branch}`), wip, "its branch stays where it was");
  assert.equal(parkedEntries(repo.dir).length, 1, "it waits in the queue with its doubt");
  assert.equal(settledEntries(repo.dir).length, 0);
});

test("outside auto the same unit waits for the human, and the switch settles nothing", () => {
  const { repo, id, wip } = setAside({ policy: DEFAULT });

  assert.match(statusAction(repo), /pb-questions/);
  assert.equal(entryFacts(repo.dir, parkedEntries(repo.dir)[0], null).waiting, true);
  assert.equal(readLedger(parkedLedgerPath(repo.dir, id)).policy.mode, "default");
  assert.equal(git(repo, "rev-parse", "HEAD"), wip);
});
