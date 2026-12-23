// Scenario: settle-respects-answer. Who decides a question, in order: the human's answer is final; the session's explicit
// settle flag wins over pb's own answer; pb decides only where nobody answered, and its decisions stay reversible.
// Seen live on an older pb: `pb question settle 59 --keep` on pb's own rework answer came back settled as rework; pb's
// auto-kept question 45 could not be reworked later, so the run raised a duplicate; a rework the session asked for was
// turned into a note at G:publish because the unit's cap was spent; and that cap, meant as one follow-up, let two reworks
// through. The rework cap follows the stall rule instead: a rework that addresses something new is never blocked, only a
// review that leaves what an earlier review in the row already left (the same rework again, on nothing new).
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

import { makeRepo, pb, writePlan } from "./cli-repo-fixture.mjs";
import { pbJson } from "./pb-json.mjs";
import { FIXED_LATER_ANSWER, addQuestions } from "../../shared-node/questions.mjs";
import { followUpAtCap, openedFromReview, reworkRefused } from "../../shared-node/rework-cap.mjs";

const PLAN = ["## Tasks", "### T1: tracer", "#### PR: T1a Solo", "- [x] **Task 1: one**", "  body one", "- [ ] **Task 2: two**", "  body two", ""].join("\n");
const unitPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "unit.json");
const unitOf = (repo) => JSON.parse(readFileSync(unitPath(repo), "utf8"));
const planOf = (repo) => readFileSync(join(repo.dir, "docs", "plan.md"), "utf8");

function repoWith(unit) {
  const repo = makeRepo({ openTask: false });
  writeFileSync(unitPath(repo), JSON.stringify({ unit: "T1a Solo", plan: "docs/plan.md", tasks: [], commits: [], ...unit }));
  writePlan(repo, PLAN);
  return repo;
}

const ENDED = "2026-12-14T10:00:00.000Z";
const done = (title, over = {}) => ({ title, endedAt: ENDED, ...over });
const pbRework = (over = {}) => ({ gate: "G:task-end", task: "Task 1: one", step: "the final review", ambiguity: "Task 1: one left a problem that can lose your work: x drops y (a.mjs:3). Should it be reworked?", answer: "Rework them in this unit", answeredBy: "pb", answeredAt: ENDED, ...over });

describe("the session's explicit settle wins over pb's own answer", () => {
  test("--keep on pb's own rework answer keeps it: no rework task is added", () => {
    const repo = repoWith({ questions: [pbRework()] });

    const { code, stdout, stderr } = pb(repo, "question", "settle", "1", "--keep");

    assert.equal(code, 0, stderr);
    assert.equal(pbJson(stdout).settled, "keep");
    assert.equal(unitOf(repo).questions[0].settled, "keep");
    assert.equal(planOf(repo), PLAN, "no task was added to the plan");
  });

  test("the human's own Rework answer is final: the session's --keep does not undo it", () => {
    const repo = repoWith({ questions: [pbRework({ answeredBy: undefined, answer: "Rework it, and add a test" })] });

    const settled = pbJson(pb(repo, "question", "settle", "1", "--keep").stdout);

    assert.equal(settled.settled, "rework");
  });

  test("--rework on pb's own rework answer adds the task even once the row of reworks stalled: never a silent note", () => {
    const left = (title) => ({ gate: "G:task-end", task: title, step: "the final review", ambiguity: `${title} left x drops y (a.mjs:3). Should it be reworked?`, findings: ["x drops y (a.mjs:3)"] });
    const repo = repoWith({ tasks: [done("Task 1: one"), done("Rework 1 in T1a Solo: x", { fromReview: true }), done("Rework 2 in T1a Solo: x", { fromReview: true })], questions: [left("Task 1: one"), left("Rework 1 in T1a Solo: x"), left("Rework 2 in T1a Solo: x"), pbRework({ task: "Rework 2 in T1a Solo: x" })] });

    const settled = pbJson(pb(repo, "question", "settle", "4", "--rework").stdout);

    assert.equal(settled.settled, "rework");
    assert.equal(settled.noted, undefined);
    assert.match(planOf(repo), /Rework 1 in T1a Solo/);
  });
});

describe("pb's own decisions are reversible; the human's are final", () => {
  test("a question pb kept on its own is reopened as a rework when the session settles it --rework", () => {
    const repo = repoWith({ questions: [pbRework({ answer: "Go on as the task says", settled: "keep" })] });

    const { code, stdout, stderr } = pb(repo, "question", "settle", "1", "--rework");

    assert.equal(code, 0, stderr);
    assert.equal(pbJson(stdout).settled, "rework");
    assert.equal(unitOf(repo).questions[0].settled, "rework");
    assert.match(planOf(repo), /- \[ \] \*\*Rework 1 in T1a Solo/);
  });

  test("a question the human answered and the session settled stays settled", () => {
    const repo = repoWith({ questions: [pbRework({ answeredBy: undefined, answer: "Leave it", settled: "keep" })] });

    const { code, stderr } = pb(repo, "question", "settle", "1", "--rework");

    assert.equal(code, 1);
    assert.match(stderr, /already settled/);
  });

  test("a rework already settled is not settled again", () => {
    const repo = repoWith({ questions: [pbRework({ settled: "rework", rework: "Rework 1 in T1a Solo: x" })] });

    const { code, stderr } = pb(repo, "question", "settle", "1", "--rework");

    assert.equal(code, 1);
    assert.match(stderr, /already settled/);
  });
});

// ---------- the rework cap: a retry must bring something new ----------

const reviewLeft = (title, findings) => ({ gate: "G:task-end", task: title, step: "the final review", ambiguity: `${title} was ticked done while its review had found real problems: ${findings.join("; ")}. Should they be reworked?`, findings });
const row = (...tries) => ({
  tasks: tries.map(([title], i) => done(title, i === 0 ? {} : { fromReview: true })),
  questions: tries.flatMap(([title, findings]) => (findings.length === 0 ? [] : [reviewLeft(title, findings)])),
});
const items = (findings) => [{ step: "the final review", ambiguity: "Rework n was ticked done. Should they be reworked?", findings }];

describe("a rework that addresses something new is never blocked", () => {
  test("each review leaving findings no review before it left: the row goes on, however long", () => {
    const unit = { ...row(["Task 1", ["a (x.mjs:1)"]], ["Rework 1", ["b (x.mjs:2)"]], ["Rework 2", ["c (x.mjs:3)"]], ["Rework 3", ["d (x.mjs:4)"]]), openedFromReview: true };

    assert.equal(followUpAtCap(unit, items(["e (x.mjs:5)"])), false);
    assert.equal(reworkRefused(unit, true), false);
  });

  test("a review that left only what an earlier one left is the same rework again: its findings are notes", () => {
    const unit = { ...row(["Task 1", ["a (x.mjs:1)"]]), openedFromReview: true };

    assert.equal(followUpAtCap(unit, items(["a (x.mjs:1)"])), true);
  });

  test("a finding whose lines moved is still the same finding", () => {
    const unit = { ...row(["Task 1", ["a (x.mjs:10-12)"]]), openedFromReview: true };

    assert.equal(followUpAtCap(unit, items(["a (x.mjs:14-16)"])), true);
  });

  test("a review that left fewer of the same findings made progress", () => {
    const unit = { ...row(["Task 1", ["a (x.mjs:1)", "b (x.mjs:2)"]]), openedFromReview: true };

    assert.equal(followUpAtCap(unit, items(["a (x.mjs:1)"])), false);
  });

  test("a task not born of a review is never at the cap", () => {
    assert.equal(followUpAtCap(row(["Task 1", ["a (x.mjs:1)"]]), items(["a (x.mjs:1)"])), false);
  });
});

describe("the cap counts what it says, exactly", () => {
  test("the row stops at the first review that brought nothing new, and not one try before", () => {
    const tries = [["Task 1", ["a", "b"]], ["Rework 1", ["a"]], ["Rework 2", ["a"]]];

    assert.equal(reworkRefused(row(...tries.slice(0, 1)), true), false, "the first rework opens");
    assert.equal(reworkRefused(row(...tries.slice(0, 2)), true), false, "its follow-up opens: Rework 1 fixed b");
    assert.equal(reworkRefused(row(...tries), true), true, "Rework 2 left only a, which Rework 1 left too");
  });

  test("a rework the session settled is never refused: its settle was an explicit answer", () => {
    const unit = row(["Task 1", ["a"]], ["Rework 1", ["a"]]);
    const settled = { ...pbRework(), settled: "rework", rework: "Rework 2 in T1a Solo: x" };

    assert.equal(reworkRefused({ ...unit, questions: [...unit.questions, settled] }, true, "Rework 2 in T1a Solo: x"), false);
    assert.equal(reworkRefused(unit, true, "Rework 2 in T1a Solo: y"), true);
  });
});

describe("findings a later commit fixed never spend the cap", () => {
  test("pb plan next closes pb's own rework answer whose finding a later commit fixed before it asks for a settle: no rework", () => {
    const git = (dir, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" }).trim();
    const repo = makeRepo({ openTask: false });
    const lines = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`);
    writeFileSync(join(repo.dir, "cart.py"), `${lines.join("\n")}\n`);
    git(repo.dir, "add", "cart.py");
    git(repo.dir, "commit", "-q", "-m", "reviewed");
    const reviewed = git(repo.dir, "rev-parse", "HEAD");
    writeFileSync(join(repo.dir, "cart.py"), `${lines.map((line, i) => (i === 2 ? "fixed" : line)).join("\n")}\n`);
    git(repo.dir, "commit", "-q", "-am", "later fix");
    const head = git(repo.dir, "rev-parse", "HEAD");
    writeFileSync(unitPath(repo), JSON.stringify({ unit: "T1a Solo", plan: "docs/plan.md", tasks: [done("Task 1: one", { fullSuite: { passed: true, runs: [], head } })], commits: [], questions: [pbRework({ places: [{ where: "cart.py:3", since: reviewed }] })] }));
    writePlan(repo, PLAN);

    const out = pbJson(pb(repo, "plan", "next", "docs/plan.md").stdout);

    assert.equal(out.answered, undefined, "nothing is left for the session to settle");
    assert.deepEqual([unitOf(repo).questions[0].answer, unitOf(repo).questions[0].settled], [FIXED_LATER_ANSWER, "keep"]);
    assert.equal(planOf(repo), PLAN, "no rework was added");
  });

  test("a task whose only finding was closed as fixed left nothing: the next task is not born of its review", () => {
    const unit = { tasks: [done("Task 1")], questions: [{ ...reviewLeft("Task 1", ["a (x.mjs:1)"]), answer: FIXED_LATER_ANSWER, answeredBy: "pb", settled: "keep" }] };

    assert.equal(openedFromReview(unit), false);
  });

  test("nor does a fixed finding count as seen: when it comes back it is new", () => {
    const unit = { tasks: [done("Task 1")], questions: [{ ...reviewLeft("Task 1", ["a (x.mjs:1)"]), answer: FIXED_LATER_ANSWER, answeredBy: "pb", settled: "keep" }], openedFromReview: true };

    assert.equal(followUpAtCap(unit, items(["a (x.mjs:1)"])), false);
  });
});

describe("a question keeps the findings it was raised for, so the cap can tell a repeat from something new", () => {
  test("addQuestions keeps each doubt's findings", () => {
    const unit = addQuestions({ questions: [] }, { gate: "G:task-end", task: "Task 1", doubts: [{ step: "the final review", ambiguity: "Two problems. Should they be reworked?", findings: ["a (x.mjs:1)", "b (x.mjs:2)"] }] });

    assert.deepEqual(unit.questions[0].findings, ["a (x.mjs:1)", "b (x.mjs:2)"]);
  });
});
