// Waiting on the human never stops the work. A unit at G:publish that the human has not approved is parked (its branch and
// run state kept, nothing pushed) and pb goes on to the plan's next unit, stacked on the parked unit's local branch when
// it depends on it. The human answers parked units from /pb-questions whenever they come back; at the next task boundary
// pb takes an approved one up and publishes it, parents before children. The same holds for a unit waiting on a decision
// or a [HUMAN] task, when the next unit does not depend on it.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { headOf } from "../../shared-node/checkpoint.mjs";
import { readRun } from "../../shared-node/next-action.mjs";
import { unparkRun } from "../../shared-node/parked.mjs";
import { parkedWait } from "../../shared-node/parked-view.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";
import { ROOT, pb, pbWithEnv } from "./cli-repo-fixture.mjs";
import { installGhShim } from "./gh-shim-fixture.mjs";
import { evalGate, git, readUnitRecord } from "./publish-fixture.mjs";
import { changeUnit, draftOpenPublishRun, ledgerFile, planFile, publishRun, runDirOf, statusAction, withPlan } from "./publishable-unit-fixture.mjs";

const PLAN_PATH = ".pairingbuddy/plan.md";
const unitPlan = ({ importDepends = true, reportDepends = true } = {}) => [
  "# Plan", "", "## Tasks", "", "### Tracer 1: Data", "",
  "#### PR: Export", "", "- [x] **Task A**", "", "  Add the export.", "",
  "#### PR: Import", "", ...(importDepends ? ["Depends on: Export", ""] : []), "- [ ] **Task B**", "", "  Add the import.", "",
  "#### PR: Report", "", ...(reportDepends ? ["Depends on: Import", ""] : []), "- [ ] **Task C**", "", "  Add the report.", "",
].join("\n");

function json(result) {
  assert.equal(result.code, 0, `exit 0: ${result.stderr}${result.stdout}`);
  return JSON.parse(result.stdout);
}

// Export's publish run, drafted, with G:publish asked and not answered: the human is away.
function waitingAtPublish(plan = unitPlan()) {
  const unit = publishRun({ approve: false });
  withPlan(unit.repo, plan);
  changeUnit(unit.repo, { type: "chore" });
  assert.equal(evalGate(unit.repo).result, "needs-human");
  return unit;
}

const parkedDir = (repo) => join(repo.dir, ".pairingbuddy", "parked");
const parkedIds = (repo) => (existsSync(parkedDir(repo)) ? readdirSync(parkedDir(repo)).filter((name) => existsSync(join(parkedDir(repo), name, "parked.json"))).sort() : []);
const entryOf = (repo, id) => JSON.parse(readFileSync(join(parkedDir(repo), id, "parked.json"), "utf8"));
const parkedUnitOf = (repo, id) => JSON.parse(readFileSync(join(parkedDir(repo), id, ".pairingbuddy", "run", "unit.json"), "utf8"));
const branchTip = (repo, branch) => git(repo, "rev-parse", `refs/heads/${branch}`);

// A ledger as an older pb left it: fields this pb no longer knows, signed as that pb signed it.
const canonical = (v) => (Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
  : v !== null && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}` : JSON.stringify(v));
function writtenByOlderPb(path, extra) {
  const { sha, ...content } = { ...JSON.parse(readFileSync(path, "utf8")), ...extra };
  writeFileSync(path, JSON.stringify({ ...content, sha: createHash("sha256").update(canonical(content)).digest("hex") }));
}

function park(repo) {
  const parked = json(pb(repo, "unit", "park"));
  assert.ok(parked.parked, JSON.stringify(parked));
  return parked.parked;
}

// The plan's next unit opened and one task done in it, as a finished task leaves the unit: a commit, its box ticked and
// its record. The unit's type is a chore, so no runner that selects one test is needed.
function buildNextUnit(repo, slug, title) {
  const next = json(pb(repo, "plan", "next", PLAN_PATH));
  assert.equal(next.next?.title, title, JSON.stringify(next));
  json(pb(repo, "unit", "open", "--type", "chore", "--slug", slug, "--plan", PLAN_PATH));
  writeFileSync(join(repo.dir, `${slug}.txt`), `${slug}\n`);
  git(repo, "add", `${slug}.txt`);
  git(repo, "commit", "-q", "-m", `feat: ${slug}`);
  const head = headOf(repo.dir);
  writeFileSync(planFile(repo), readFileSync(planFile(repo), "utf8").replace(`- [ ] **${title}**`, `- [x] **${title}**`));
  const unit = readUnitRecord(repo);
  changeUnit(repo, { tasks: [{ title, stages: [], gateSources: {}, lenses: {}, headSha: head, reportSummary: null, blocking: [], attempts: {}, lessons: [], spend: null, fullSuite: { passed: true, head } }], commits: [...unit.commits, head] });
}

test("a unit waiting at G:publish is parked, and pb names the plan's next unit instead of waiting", () => {
  const { repo, branch } = waitingAtPublish();
  const tip = headOf(repo.dir);

  assert.match(statusAction(repo), /Run node \S+ unit park\b/);
  const id = park(repo);

  assert.equal(existsSync(join(runDirOf(repo), "unit.json")), false, "the root has no unit open");
  assert.equal(existsSync(join(runDirOf(repo), "task")), false, "the publish run went with the unit");
  const entry = entryOf(repo, id);
  assert.equal(entry.unit, "Export");
  assert.equal(entry.kind, "publish");
  assert.equal(entry.branch, branch);
  assert.equal(entry.head, tip);
  assert.equal(branchTip(repo, branch), tip, "the branch is kept where it was");
  assert.equal(git(repo, "status", "--porcelain"), "", "the tree stays clean");
  assert.match(statusAction(repo), /plan next \S+plan\.md/);
  assert.equal(readRun(ROOT, repo.dir).humanHolds, false, "the stop hook does not let the session idle");
});

test("the next unit that depends on a parked unit stacks on its local branch", () => {
  const { repo, branch } = waitingAtPublish();
  park(repo);

  const next = json(pb(repo, "plan", "next", PLAN_PATH));
  assert.equal(next.next.unit, "Import");
  const opened = json(pb(repo, "unit", "open", "--type", "chore", "--slug", "import", "--plan", PLAN_PATH));

  assert.equal(opened.base, branch);
  const unit = readUnitRecord(repo);
  assert.equal(unit.baseSha, branchTip(repo, branch));
  assert.deepEqual(unit.stackedOn, { unit: "Export", branch, local: true });
});

// The follow-up of Export (pb's rework ledger links it), carrying the findings given as prints.
// gists: each carried finding's gist, with the symbols its reviewer declared after it when it declared some.
function asFollowUpOfExport(repo, gists) {
  const carried = gists.map((said) => (Array.isArray(said) ? { file: null, words: [], class: "messy", gist: said[0], symbols: said[1] } : { file: null, words: [], class: "messy", gist: said }));
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "rework-ledger.json"), JSON.stringify({ units: { Export: { entries: [], followUp: "Import", carried }, Import: { of: "Export" } } }));
}

// Live (Gap 15): a later round of the unit had removed routeBack everywhere, and its follow-up still opened for it.
test("a follow-up whose every finding is gone at its unit's branch opens nothing, and pb skips it in the plan", () => {
  const { repo } = waitingAtPublish();
  park(repo);
  asFollowUpOfExport(repo, [["the ledger schema drops routeBack the code still writes", ["routeBack"]]]);

  const refused = pb(repo, "unit", "open", "--type", "chore", "--slug", "import", "--plan", PLAN_PATH);

  assert.equal(refused.code, 1, refused.stdout);
  assert.match(refused.stderr, /no longer stands.*routeBack is gone/);
  assert.equal(existsSync(join(runDirOf(repo), "unit.json")), false, "no unit opened");
  assert.match(readFileSync(planFile(repo), "utf8"), /- \[ \] \*\*Task B\*\*\n\s+Skipped by pb: .*routeBack is gone/);
  assert.equal(json(pb(repo, "plan", "next", PLAN_PATH)).next.unit, "Report", "pb plan next passes over it");
});

test("a follow-up with one finding gone opens for the rest, and its doubts name the gone one and the one pb could not judge", () => {
  const { repo, branch } = waitingAtPublish();
  park(repo);
  asFollowUpOfExport(repo, [["the ledger schema drops routeBack the code still writes", ["routeBack"]], "the function is long"]);

  const opened = json(pb(repo, "unit", "open", "--type", "chore", "--slug", "import", "--plan", PLAN_PATH));

  assert.equal(opened.base, branch, "it stacks on its unit's branch");
  const said = readUnitRecord(repo).questions.map(({ ambiguity }) => ambiguity).join("\n");
  assert.match(said, /no longer stands at .*routeBack is gone/);
  assert.match(said, /pb could not tell whether it still stands: it names no symbol to look for/);
});

test("a next unit that depends on nothing parked branches from the base", () => {
  const { repo } = waitingAtPublish(unitPlan({ importDepends: false }));
  park(repo);

  const opened = json(pb(repo, "unit", "open", "--type", "chore", "--slug", "import", "--plan", PLAN_PATH));

  assert.equal(opened.base, "main");
  assert.equal(readUnitRecord(repo).stackedOn, undefined);
});

// Tracer letters say the order a feature's slices build in (T1a, then T1b): a unit opening on the base after a parked,
// unpublished earlier letter with no Depends on line gets a notice at the start, not a conflict at merge.
test("a unit after a parked earlier letter of its tracer with no Depends on line opens on the base with a notice", () => {
  const plan = ["# Plan", "", "## Tasks", "", "### T1a: Data", "", "#### PR: Export", "", "- [x] **Task A**", "", "  Add the export.", "",
    "### T1b: Data", "", "#### PR: Import", "", "- [ ] **Task B**", "", "  Add the import.", ""].join("\n");
  const { repo } = waitingAtPublish(plan);
  park(repo);

  const opened = json(pb(repo, "unit", "open", "--type", "chore", "--slug", "import", "--plan", PLAN_PATH));

  assert.equal(opened.base, "main");
  assert.equal(opened.notices?.length, 1, JSON.stringify(opened));
  assert.match(opened.notices[0], /unit "Import" \(T1b\) follows "Export" \(T1a\).*Depends on: Export/);
});

// Live, 2026-12-17: a parked publish unit whose ledger no longer held the G:publish question showed nowhere, and pb took it
// up for nothing. Its own kept question asks it, and the human's approval moves it.
test("a parked publish unit whose ledger lost its G:publish question still asks, and takes the human's approval", () => {
  const { repo } = waitingAtPublish();
  const id = park(repo);
  const parkedLedger = join(parkedDir(repo), id, ".pairingbuddy", "run", "task", "ledger.json");
  updateLedger(parkedLedger, (ledger) => ({ ...ledger, needsHuman: null }));
  buildNextUnit(repo, "import", "Task B");

  const ledger = JSON.parse(readFileSync(parkedLedger, "utf8"));
  assert.notEqual(parkedWait({ ...entryOf(repo, id), id }, ledger), null, "the approval is asked from the parked entry");
  const answered = pb(repo, "human", "parked", id, "publish");

  assert.equal(answered.code, 0, answered.stderr);
  assert.match(statusAction(repo), new RegExp(`answered its G:publish.*Run node \\S+ unit switch ${id}\\b`));
});

test("the human approves a parked unit from outside the session; pb takes it up at the next task boundary and publishes it", () => {
  const { repo, branch } = waitingAtPublish();
  const exportId = park(repo);
  buildNextUnit(repo, "import", "Task B");

  const answered = pb(repo, "human", "parked", exportId, "publish");
  assert.equal(answered.code, 0, answered.stderr);
  assert.match(statusAction(repo), new RegExp(`Run node \\S+ unit switch ${exportId}\\b`));
  const switched = json(pb(repo, "unit", "switch", exportId));

  assert.equal(git(repo, "rev-parse", "--abbrev-ref", "HEAD"), branch, "Export's branch is checked out again");
  assert.equal(readUnitRecord(repo).unit, "Export");
  const importId = switched.setAside;
  assert.equal(entryOf(repo, importId).unit, "Import");
  assert.match(statusAction(repo), /Run node \S+ publish\b/);

  const gh = installGhShim();
  const published = json(pbWithEnv(repo, gh.env({ PAIRINGBUDDY_GATE_POLICY: undefined }), "publish"));
  assert.equal(published.result, "published");
  const child = parkedUnitOf(repo, importId);
  assert.equal(child.stackedOn.local, undefined, "the child is no longer stacked on a local branch");
  assert.equal(child.stackedOn.pr, published.url);
  assert.equal(entryOf(repo, importId).stackedOn.pr, published.url);
  assert.match(statusAction(repo), new RegExp(`Run node \\S+ unit switch ${importId}\\b`), "the unit set aside is taken up again");
});

test("a parked unit whose ledger an older pb wrote, with fields since retired, is switched to and the fields are gone", () => {
  const { repo } = waitingAtPublish();
  const exportId = park(repo);
  buildNextUnit(repo, "import", "Task B");
  assert.equal(pb(repo, "human", "parked", exportId, "publish").code, 0);
  const parkedLedger = join(parkedDir(repo), exportId, ".pairingbuddy", "run", "task", "ledger.json");
  writtenByOlderPb(parkedLedger, { autoRetries: 1, configApproval: { asked: true } });

  json(pb(repo, "unit", "switch", exportId));

  const after = JSON.parse(readFileSync(ledgerFile(repo), "utf8"));
  assert.equal(Object.hasOwn(after, "autoRetries") || Object.hasOwn(after, "configApproval"), false, "the retired fields are dropped");
});

test("a switch that fails is never named again for the same cause, and the open unit stays open", () => {
  const { repo } = waitingAtPublish();
  const exportId = park(repo);
  buildNextUnit(repo, "import", "Task B");
  assert.equal(pb(repo, "human", "parked", exportId, "publish").code, 0);
  writeFileSync(join(parkedDir(repo), exportId, ".pairingbuddy", "run", "task", "ledger.json"), "{ not json");

  assert.notEqual(pb(repo, "unit", "switch", exportId).code, 0);

  assert.doesNotMatch(statusAction(repo), new RegExp(`unit switch ${exportId}\\b`));
  assert.equal(readUnitRecord(repo).unit, "Import");
});

test("a child never publishes before its parent", () => {
  const { repo } = waitingAtPublish();
  park(repo);
  buildNextUnit(repo, "import", "Task B");
  json(pb(repo, "run", "open", "--kind", "publish"));
  const importLedger = JSON.parse(readFileSync(ledgerFile(repo), "utf8"));
  assert.equal(importLedger.kind, "publish");

  const gh = installGhShim();
  updateLedger(ledgerFile(repo), (ledger) => ({ ...ledger, stage: { ...ledger.stage, status: "done" }, stages: [{ name: "pr-draft", status: "done" }], gates: { ...ledger.gates, "G:publish": { source: "human", answer: "approve", headSha: headOf(repo.dir) } } }));
  const refused = pbWithEnv(repo, gh.env({ PAIRINGBUDDY_GATE_POLICY: undefined }), "publish");

  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /Export.*not published yet/);
  assert.equal(gh.prCreates().length, 0);
});

// The unit open now goes to G:publish the way the first one did, and is asked: the human is away.
function toPublish(repo, draft) {
  json(pb(repo, "run", "open", "--kind", "publish"));
  draftOpenPublishRun(repo, { draft });
  assert.equal(evalGate(repo).result, "needs-human");
}

const draftOf = (repo, id) => JSON.parse(readFileSync(join(parkedDir(repo), id, ".pairingbuddy", "run", "task", "artifacts", "pr-draft.draft-pull-request.-.r1.a1.json"), "utf8"));
const idOf = (repo, unit) => parkedIds(repo).find((id) => entryOf(repo, id).unit === unit);

test("an approved child waits while its parent waits, and the run waits on the human only when nothing else can go on", () => {
  const { repo } = waitingAtPublish();
  const exportId = park(repo);
  const draft = draftOf(repo, exportId);
  buildNextUnit(repo, "import", "Task B");
  toPublish(repo, draft);
  const importId = park(repo);
  assert.equal(pb(repo, "human", "parked", importId, "publish").code, 0, "the human approves Import alone");
  buildNextUnit(repo, "report", "Task C");
  toPublish(repo, draft);
  park(repo);

  const action = statusAction(repo);
  assert.doesNotMatch(action, /unit switch/);
  assert.match(action, /\/pb-questions/);
  assert.match(action, /"Export"/);
  assert.equal(readRun(ROOT, repo.dir).humanHolds, true, "only the human moves it on now");
  assert.equal(idOf(repo, "Report") !== undefined, true);
});

test("keep local is refused for a parked unit that another unit stacks on", () => {
  const { repo } = waitingAtPublish();
  const exportId = park(repo);
  buildNextUnit(repo, "import", "Task B");

  const refused = pb(repo, "human", "parked", exportId, "keep-local");

  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /Import/);
});

test("a rework answer for a parked unit is taken up before the plan's next unit", () => {
  const { repo } = waitingAtPublish(unitPlan({ importDepends: false }));
  const exportId = park(repo);

  const answered = pb(repo, "human", "parked", exportId, "rework", "write", "JSON", "too");
  assert.equal(answered.code, 0, answered.stderr);

  assert.equal(parkedUnitOf(repo, exportId).questions.at(-1).answer, "Rework: write JSON too");
  assert.match(statusAction(repo), new RegExp(`Run node \\S+ unit switch ${exportId}\\b`));
});

test("a unit waiting on a [HUMAN] task is parked when the next unit does not depend on it", () => {
  const plan = unitPlan({ importDepends: false }).replace("  Add the export.\n", "  Add the export.\n\n- [ ] **[HUMAN] Check the CSV by hand**\n");
  const { repo } = waitingAtPublish(plan);
  // The publish run ends for the human task, as pb plan next ends it once the unit needs a task.
  assert.match(statusAction(repo), /Run node \S+ unit park\b/);
  const id = park(repo);

  assert.equal(entryOf(repo, id).kind, "human-task");
  assert.match(statusAction(repo), /plan next/);
});

// Conflicts a base merge left marked, still there after two tasks tried them, are the human's: the unit is parked like any
// other decision, and the build goes on with the next unit.
test("a unit whose merge conflicts the tasks that tried could not resolve is parked when the next unit does not depend on it", () => {
  const { repo } = waitingAtPublish(unitPlan({ importDepends: false }));
  writeFileSync(join(repo.dir, "same.txt"), "<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> origin/main\n");
  git(repo, "add", "same.txt");
  git(repo, "commit", "-q", "-m", "merge with conflicts marked");
  const sha = headOf(repo.dir);
  changeUnit(repo, { mergeConflicts: [{ sha, target: "origin/main", files: ["same.txt"] }] });
  const mends = [1, 2, 3].map((k) => `- [x] **Mend ${k} in Export: resolve the conflicts the merge of origin/main left at ${sha.slice(0, 7)}**`).join("\n\n");
  writeFileSync(planFile(repo), readFileSync(planFile(repo), "utf8").replace("  Add the export.\n", `  Add the export.\n\n${mends}\n`));

  assert.match(statusAction(repo), /Run node \S+ unit park\b/);
  const id = park(repo);

  assert.equal(entryOf(repo, id).kind, "decision");
  assert.match(entryOf(repo, id).why ?? "", /conflicts/);
  assert.match(statusAction(repo), /plan next/);
});

test("a code run waiting on the human at a gate is parked when the next unit does not depend on it", () => {
  const { repo } = waitingAtPublish(unitPlan({ importDepends: false }));
  updateLedger(ledgerFile(repo), (ledger) => ({ ...ledger, kind: "code", taskType: "new_feature", needsHuman: { gate: "G:task-end", reason: "a real problem is left unfixed", seq: ledger.seq + 1, question: { question: "Approve?", header: "Task end", options: [{ label: "approve", description: "" }, { label: "redo", description: "" }, { label: "stop", description: "" }], multiSelect: false } } }));

  assert.match(statusAction(repo), /Run node \S+ unit park\b/);
  const id = park(repo);

  assert.equal(entryOf(repo, id).kind, "decision");
  const answered = pb(repo, "human", "parked", id, "approve");
  assert.equal(answered.code, 0, answered.stderr);
  assert.match(statusAction(repo), new RegExp(`unit switch ${id}\\b`));
});

// H3: dependants stack on a parked unit only when its last task's own full suite passed at HEAD. A task record with no
// full suite is not finished code, whatever else it shows.
const parkAtTaskEndGate = (repo) => {
  updateLedger(ledgerFile(repo), (ledger) => ({ ...ledger, kind: "code", taskType: "new_feature", commits: [], needsHuman: { gate: "G:task-end", reason: "a real problem is left unfixed", seq: ledger.seq + 1, question: { question: "Approve?", header: "Task end", options: [{ label: "approve", description: "" }], multiSelect: false } } }));
  return park(repo);
};

test("a unit parked on a decision whose last task's full suite passed at HEAD is finished code its dependants stack on", () => {
  const { repo } = waitingAtPublish(unitPlan({ importDepends: false }));

  assert.equal(entryOf(repo, parkAtTaskEndGate(repo)).green, true);
});

test("a unit parked on a decision whose last task has no full suite on record is not finished code", () => {
  const { repo } = waitingAtPublish(unitPlan({ importDepends: false }));
  const unit = readUnitRecord(repo);
  changeUnit(repo, { tasks: unit.tasks.map((task) => ({ ...task, fullSuite: null })) });

  assert.equal(entryOf(repo, parkAtTaskEndGate(repo)).green, undefined);
});

// Principle 4: a unit that cannot get fully green never blocks the plan. Its dependant opens on its last green commit, never
// its red tip, and carries a doubt pb decided, for the end review.
test("the next unit that depends on a parked unit that is not green opens on its last green commit, with a doubt", () => {
  const { repo, branch } = waitingAtPublish();
  const green = headOf(repo.dir);
  const unit = readUnitRecord(repo);
  changeUnit(repo, { tasks: unit.tasks.map((task) => ({ ...task, headSha: green, fullSuite: { passed: true, head: green } })) });
  writeFileSync(join(repo.dir, "half.txt"), "half done\n");
  git(repo, "add", "half.txt");
  git(repo, "commit", "-q", "-m", "wip: half of the next task");
  const entry = entryOf(repo, parkAtTaskEndGate(repo));
  assert.equal(entry.greenSha, green, "the park keeps the last green commit");

  const opened = json(pb(repo, "unit", "open", "--type", "chore", "--slug", "import", "--plan", PLAN_PATH));

  assert.equal(opened.base, branch);
  const next = readUnitRecord(repo);
  assert.equal(next.baseSha, green, "built on the last green commit, not the red tip");
  assert.equal(next.stackedOn.at, green);
  assert.match(next.questions.at(-1).ambiguity, /Export did not get fully green/);
  assert.equal(next.questions.at(-1).answeredBy, "pb");
});

test("the same unit parked twice keeps its place in the queue by when it was first parked", () => {
  const { repo } = waitingAtPublish(unitPlan({ importDepends: false }));
  const first = park(repo);
  json(pb(repo, "unit", "switch", first));
  const second = park(repo);

  assert.equal(second.split("-")[0], first.split("-")[0], `${second} keeps ${first}'s place`);
  assert.equal(parkedIds(repo).length, 1);
});

test("a unit not yet open whose first task is a [HUMAN] task waits in the queue while a later unit that does not depend on it is built", () => {
  const plan = unitPlan({ importDepends: false, reportDepends: false }).replace("- [ ] **Task B**", "- [ ] **[HUMAN] Pick the import format**");
  const { repo } = waitingAtPublish(plan);
  park(repo);

  assert.match(statusAction(repo), /plan next/);
  const next = json(pb(repo, "plan", "next", PLAN_PATH));

  assert.equal(next.next.unit, "Report");
  const waiting = parkedIds(repo).map((id) => entryOf(repo, id)).find(({ unit }) => unit === "Import");
  assert.equal(waiting?.kind, "human-task", "Import waits in the human's queue");
  json(pb(repo, "unit", "open", "--type", "chore", "--slug", "report", "--plan", PLAN_PATH));
  assert.equal(readUnitRecord(repo).unit, "Report");
});

test("once the human does a queued unit's [HUMAN] task, pb takes the unit out of the queue and the plan names its next task", () => {
  const plan = unitPlan({ importDepends: false, reportDepends: false }).replace("- [ ] **Task B**", "- [ ] **[HUMAN] Pick the import format**\n\n- [ ] **Task B2**");
  const { repo } = waitingAtPublish(plan);
  park(repo);
  json(pb(repo, "plan", "next", PLAN_PATH));
  const queued = parkedIds(repo).find((id) => entryOf(repo, id).unit === "Import");
  writeFileSync(planFile(repo), readFileSync(planFile(repo), "utf8").replace("- [ ] **[HUMAN] Pick the import format**", "- [x] **[HUMAN] Pick the import format**"));

  assert.match(statusAction(repo), new RegExp(`unit switch ${queued}\\b`));
  json(pb(repo, "unit", "switch", queued));

  assert.equal(parkedIds(repo).includes(queued), false);
  assert.equal(json(pb(repo, "plan", "next", PLAN_PATH)).next.title, "Task B2");
});

// Every absolute path pb shows of a parked unit names a file that exists for it: its ask (the pane, the band and
// /pb-questions) and pb human parked list point at the parked copy, and once the unit is taken up again its stored question
// points at run/ again (live, 2026-12-16: T12c1's ask named <repo>/.pairingbuddy/run/pr-body.md while parked).
// A path ends at a space, a quote or an escape (pb human parked list prints JSON, whose newlines are \n).
const pathsIn = (text) => [...String(text).matchAll(/\/[^\s"'`,;()\\]*\.pairingbuddy\/[^\s"'`,;()\\]+/g)].map(([path]) => path.replace(/[.:]+$/, ""));

test("every path a parked unit's ask and list show exists, and points at run/ again once the unit is taken up", () => {
  const { repo } = waitingAtPublish();
  const id = park(repo);

  const ledger = JSON.parse(readFileSync(join(parkedDir(repo), id, ".pairingbuddy", "run", "task", "ledger.json"), "utf8"));
  const shown = [parkedWait({ ...entryOf(repo, id), id }, ledger).ask, pb(repo, "human", "parked", "list").stdout].join("\n");

  assert.match(shown, /Full description: \S+pr-body\.md/);
  for (const path of pathsIn(shown)) assert.ok(existsSync(path), `the parked unit's text names a missing file: ${path}`);

  unparkRun(repo.dir, id);
  const stored = readFileSync(ledgerFile(repo), "utf8");
  assert.ok(pathsIn(stored).some((path) => path.endsWith("/.pairingbuddy/run/pr-body.md")), stored);
  for (const path of pathsIn(stored)) assert.ok(existsSync(path), `the unit taken up again names a missing file: ${path}`);
});
