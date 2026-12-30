// A decision made in the middle of a task that adds behaviour is build work, as a review gap is. Live: a question decided
// under auto after the test list was made ("count only one kind of row, leave out one state, and add a test for each") was
// taken into the running task and written into its text, the build built only the review's gaps, and the next review
// flagged the decision unmet again. Now the decision is kept as a gap (decision-<n>): the build is handed it, and the
// task's end checks it was built. A decision that asks for a rework task of its own is that task's work, not this one's.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { decisionBehaviour } from "../../shared-node/task-decision.mjs";
import { answerAct, chosenOption } from "../../shared-node/questions.mjs";
import { edgeGapsToHand, gapOrigin, unbuiltEdgeGaps } from "../../shared-node/edge-behaviour.mjs";
import { decideInUnit } from "../../shared-node/unit-files.mjs";
import { makeRepo, pb } from "./cli-repo-fixture.mjs";

const AUTO = { policy: { mode: "auto", source: "permission_mode" } };
const STAGES_PAST_LIST = [{ name: "code-scenarios", status: "done", attempt: 1 }, { name: "code-tdd", status: "done", attempt: 1 }];
const PAST_LIST = { taskType: "new_feature", stage: { name: "code-safety-net", status: "active", runId: "wf_1", attempt: 1, startedAt: null }, stages: STAGES_PAST_LIST };
const BEFORE_LIST = { taskType: "new_feature", stage: { name: "code-scenarios", status: "active", runId: "wf_1", attempt: 1, startedAt: null }, stages: [] };
// A stop under auto, which pb takes a recommended rework for once: the run is held, so the rework is this task's.
const HELD = { ...PAST_LIST, ...AUTO, stop: { code: "tests-red", reason: "tests-red: 2 tests fail", seq: 7, why: "the same tests still fail" }, stopsCleared: { "code-safety-net": 2 } };
const RECOMMEND = "Count only rows of kind ORDER, leave out rows in state VOID, and add a test for each";
const OPTION = "Count only rows of kind ORDER in the nightly run";
const unitFile = (repo) => join(repo.dir, ".pairingbuddy", "run", "unit.json");
const openUnit = (repo) => writeFileSync(unitFile(repo), JSON.stringify({ unit: "TB1", plan: "docs/plan.md", tasks: [], commits: [] }));
const gapsOf = (repo) => repo.ledger().tests?.edgeGaps ?? [];
const agentDoubt = (options) => ({ gate: "G:task-end", task: "Task 20", doubts: [{ step: "a reviewer", ambiguity: "Which rows does the nightly run count?", options }] });
const decide = (repo, where) => writeFileSync(unitFile(repo), JSON.stringify(decideInUnit(repo.dir, JSON.parse(readFileSync(unitFile(repo), "utf8")), where)));

// Whether an answer changes anything is declared, never told from its words: pb's own answers that change nothing (go on
// as the task says, a settled note) are pb's to know, and the option a doubt offers that keeps the work as it is is
// declared on it (keep, from acting). Any other answer, short or long, is a decision the build is handed.
test("a decision's behaviour is its answer past pb's own words, and only an answer declared to change nothing has none", () => {
  assert.equal(decisionBehaviour({ answer: `Do as recommended: ${RECOMMEND}` }), RECOMMEND);
  assert.equal(decisionBehaviour({ answer: `Follow the human's earlier decision: ${RECOMMEND}.` }), RECOMMEND);
  assert.equal(decisionBehaviour({ answer: OPTION }), OPTION, "a chosen option or the human's own answer");
  assert.equal(decisionBehaviour({ answer: "Leave it as it is" }), "Leave it as it is", "words alone never declare that nothing changes");
  for (const none of [{ answer: "Go on as the task says" }, { answer: "Follow the human's earlier decision: Go on as the task says" }, { answer: "Leave it as it is", keep: "Leave it as it is" }, { answer: "Publish as it is.", keep: "Publish as it is" }, { answer: "Settled: the task that raised it ended with its full suite passing." }, { answer: "" }]) {
    assert.equal(decisionBehaviour(none), null, JSON.stringify(none));
  }
});

// A typed answer that is one of the offered options, by its whole label or by the label's words before its first colon
// (trimmed, any case), is that option with its declared kind. Only free text that matches no option is a new instruction.
test("a typed answer that names an offered option is that option: a keep adds no gap, an act asks for its act", () => {
  const offered = { options: ["Yes: rework it in this unit", "Go on: leave it as it is"], act: { answer: "Yes: rework it in this unit", does: "rework" }, keep: "Go on: leave it as it is" };

  assert.equal(decisionBehaviour({ ...offered, answer: " go on " }), null, "the keep's leading words");
  assert.equal(decisionBehaviour({ ...offered, answer: "GO ON: LEAVE IT AS IT IS" }), null, "the keep's whole label");
  assert.deepEqual(answerAct({ ...offered, answer: "yes" }), offered.act, "the act's leading words ask for its act");
  assert.equal(chosenOption({ ...offered, answer: "yes" }), offered.options[0]);
  assert.equal(chosenOption({ ...offered, answer: "yes please, and add a test" }), null, "free text matches no option");
  assert.equal(decisionBehaviour({ ...offered, answer: "yes please, and add a test" }), "yes please, and add a test");
});

test("a typed answer naming an option with no declared kind is that option's words", () => {
  assert.equal(decisionBehaviour({ options: ["Port 8080: the default one", "Port 9090"], answer: "port 8080" }), "Port 8080: the default one");
});

test("an older question with an act but no keep keeps its other option as the one that changes nothing", () => {
  assert.equal(decisionBehaviour({ answer: "Leave them as they are", options: ["Rework them in this unit", "Leave them as they are"], act: { answer: "Rework them in this unit", does: "rework" } }), null);
});

test("a doubt pb decides past the test list by the option it offers becomes a decision gap the build is handed", () => {
  const repo = makeRepo({ ledger: PAST_LIST });
  openUnit(repo);

  decide(repo, agentDoubt([OPTION, "Count every row"]));

  const gaps = gapsOf(repo);
  assert.deepEqual(gaps.map(({ id, text }) => [id, text]), [["decision-1", OPTION]]);
  assert.equal(gaps[0].from.step, "decision");
  assert.match(gapOrigin(gaps[0]), /decision/);
  assert.match(repo.ledger().task, /pb decided under auto: .*→ Count only rows/, "the decision is written into the task as before");
  const facts = { tests: repo.ledger().tests, rows: [] };
  assert.deepEqual(unbuiltEdgeGaps(facts).map(({ id }) => id), ["decision-1"], "the task's end sees it unbuilt until a test is written for it");
  assert.deepEqual(edgeGapsToHand({ ...facts, stage: { name: "code-tdd", attempt: 2 } }).map(({ id }) => id), ["decision-1"], "the build's next finish hands it on");
});

test("a recommended rework pb takes into the held task is a decision gap of that task", () => {
  const repo = makeRepo({ ledger: HELD });
  openUnit(repo);

  const added = pb(repo, "question", "add", "--recommend", RECOMMEND, "--text", "Which", "rows", "does", "the", "run", "count?");

  assert.equal(added.code, 0, added.stderr);
  assert.equal(JSON.parse(readFileSync(unitFile(repo), "utf8")).questions[0].settled, "rework", "taken as this task's rework");
  assert.deepEqual(gapsOf(repo).map(({ id, text }) => [id, text]), [["decision-1", RECOMMEND]]);
});

test("a recommended rework not taken is a rework task of its own, so it adds no gap here", () => {
  const repo = makeRepo({ ledger: PAST_LIST });
  openUnit(repo);

  assert.equal(pb(repo, "question", "add", "--recommend", RECOMMEND, "--text", "Which", "rows?").code, 0);

  assert.deepEqual(gapsOf(repo), []);
});

test("a decision made before the test list is made is no gap: the scenarios step reads it in the task", () => {
  const repo = makeRepo({ ledger: BEFORE_LIST });
  openUnit(repo);

  decide(repo, agentDoubt([OPTION]));

  assert.deepEqual(gapsOf(repo), []);
});

test("a decision to go on as the task says adds no gap", () => {
  const repo = makeRepo({ ledger: PAST_LIST });
  openUnit(repo);

  decide(repo, agentDoubt(undefined));

  assert.deepEqual(gapsOf(repo), []);
});

// Live: pb's answer to a doubt about the unit under this one ("Go on: Widgets's work is under this unit") was kept as
// decision-1 and handed to the build in every later task. pb's own answer to a doubt that offers no option and asks for
// no act is pb going on, a note about stacking or scope: it declares nothing, so it is no work.
test("pb's own answer to a doubt that offers no option and asks for no act adds no gap: a stacking note is no behaviour", () => {
  const repo = makeRepo({ ledger: PAST_LIST });
  writeFileSync(unitFile(repo), JSON.stringify({ unit: "TB2", plan: "docs/plan.md", tasks: [], commits: [], stackedOn: { unit: "Widgets", branch: "widgets", local: true } }));

  decide(repo, { gate: "G:task-end", task: "Task 20", doubts: [{ step: "a reviewer", ambiguity: "Is the Widgets work this unit needs on this branch?" }] });

  assert.match(JSON.parse(readFileSync(unitFile(repo), "utf8")).questions[0].answer, /^Go on: Widgets's work is under this unit/);
  assert.deepEqual(gapsOf(repo), []);
  assert.equal(decisionBehaviour({ answer: "Orders's work is not on this branch (not built yet): do only what stands without it", answeredBy: "pb" }), null, "a scope note");
  assert.equal(decisionBehaviour({ answer: "Go on: Widgets's work is under this unit" }), "Go on: Widgets's work is under this unit", "the human's own words are work");
});

test("the same decision written twice is one gap", () => {
  const repo = makeRepo({ ledger: PAST_LIST });
  openUnit(repo);

  decide(repo, agentDoubt([OPTION]));
  decide(repo, { ...agentDoubt([OPTION]), doubts: [{ step: "a reviewer", ambiguity: "Which rows, again?", options: [OPTION] }] });

  assert.deepEqual(gapsOf(repo).map(({ id }) => id), ["decision-1"]);
});
