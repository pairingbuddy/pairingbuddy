// One answer makes one rework task, and one merge one Mend, ever. Live, 2026-12-26 (T9b): the human's one rework answer ran
// as two tasks, Rework 3 (from pb unit rework --onto, its answer with the restack's words after it) and Rework 4 (from pb
// question settle), and the merge 6acbc13 got Mend 3 and Mend 4: pb ran each copy in full. And plan next named Mend 4 for
// the older merge 2eea606 listing only the one file of its own record, while the markers on HEAD were the newer merge's,
// in six files: a Mend names the merge that left the markers and lists every file marked now, read from the tree.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";

import { existingTaskFor } from "../../shared-node/task-once.mjs";
import { restoreTitle } from "../../shared-node/dropped-base-work.mjs";
import { reworkTask } from "../../shared-node/questions.mjs";
import { conflictMendTask, conflictNeedingTask, conflictsLeft, conflictsPastTasks, mendTaskEdits, mergeNeedingTask } from "../../shared-node/unit-end.mjs";
import { settleQuestionInUnit } from "../../shared-node/unit-files.mjs";
import { removeTask } from "../../shared-node/plan-text.mjs";
import { pendingReworks } from "../../shared-node/rework-limits.mjs";

const dirs = [];
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

const ASKED = 'What should change in "T9b Many explorations" before it is published?';
const WHAT = "Rework: rebuild T9b on top of feat/one-exploration, with critique as T9a runs it.";
const ONTO = `${WHAT}. Merging 005-t9a's branch into the unit conflicted in a.md, b.md: the conflicts are left marked for the Mend task, which runs first and keeps both sides' intent; then rework on top of 005-t9a's work`;
const question = (answer, over = {}) => ({ gate: "G:publish", task: "T9b Many explorations", step: "the human", ambiguity: ASKED, answer, answeredAt: "2026-12-24T10:00:00.000Z", ...over });

describe("existingTaskFor: the rework an answer already has", () => {
  test("a settled rework for the same answer is found, the restack's words after it or not", () => {
    const settled = [question(ONTO, { settled: "rework", rework: "Rework 3 in T9b: What should change" })];
    assert.equal(existingTaskFor({ questions: settled }, { question: question(WHAT) }), "Rework 3 in T9b: What should change");
  });

  test("a plan task, done or not, whose body carries the same question and answer is found", () => {
    const { title, text } = reworkTask("T9b", 3, question(ONTO));
    const body = text.split("\n").slice(2).join("\n");
    for (const checked of [true, false]) assert.equal(existingTaskFor({ tasks: [{ title, body, checked }] }, { question: question(WHAT) }), title);
  });

  test("another answer, or the same words to another question, is a rework of its own", () => {
    const settled = [question(ONTO, { settled: "rework", rework: "Rework 3 in T9b: x" })];
    assert.equal(existingTaskFor({ questions: settled }, { question: question("Rework: drop the gallery") }), null);
    assert.equal(existingTaskFor({ questions: settled }, { question: question(WHAT, { ambiguity: "Rework 2 left a problem. Should they be reworked?" }) }), null);
  });
});

describe("existingTaskFor: the Mend a merge already has", () => {
  const merge = { sha: "6acbc139".padEnd(40, "0"), target: "origin/feat/one-exploration", files: ["a.md"] };
  const mend = conflictMendTask("T9b", 3, merge).title;

  test("a conflict Mend naming the merge, done or not, is found", () => {
    for (const checked of [true, false]) assert.equal(existingTaskFor({ tasks: [{ title: mend, checked }] }, { merge }), mend);
  });

  test("a Mend naming another merge is not this one's", () => {
    assert.equal(existingTaskFor({ tasks: [{ title: mend }] }, { merge: { ...merge, sha: "2eea606f".padEnd(40, "1") } }), null);
  });
});

// Live, 2026-12-26 (pb gap 16): the task that brings back a merge's dropped work ran, found nothing to restore, and pb named
// it again. One restore task per merge, ever: once it ran, a merge still dropped is the human's.
describe("existingTaskFor: the restore task a merge already has", () => {
  const merge = { sha: "8beccae44118".padEnd(40, "0"), base: "735dd294210f".padEnd(40, "0"), files: ["a.txt"], count: 1 };
  const title = restoreTitle(merge);

  test("a restore task naming the merge, its record's full title or the plan's, is found", () => {
    assert.equal(existingTaskFor({ tasks: [{ title: `${title}\n\n**Goal:** bring it back` }] }, { restore: merge }), title);
    assert.equal(existingTaskFor({ tasks: [{ title, checked: true }] }, { restore: merge }), title);
  });

  test("a restore task naming another merge, or a Mend of this one, is not this one's restore", () => {
    assert.equal(existingTaskFor({ tasks: [{ title }] }, { restore: { ...merge, sha: "2eea606f".padEnd(40, "1") } }), null);
    assert.equal(existingTaskFor({ tasks: [{ title: conflictMendTask("T", 1, { ...merge, target: "origin/main" }).title }] }, { restore: merge }), null);
  });
});

describe("mergeNeedingTask: one Mend per merge, ever", () => {
  const merge = { sha: "abcdef1234567", target: "origin/main", files: ["same.txt"] };
  const mend = conflictMendTask("Export", 1, merge).title;

  test("a merge whose Mend is done gets no second one, its markers still there or not", () => {
    assert.equal(mergeNeedingTask([merge], [{ title: mend, checked: true }]), null);
  });
});

// Two merges over real git, as T9b had them: the older one marked a.txt and was mended; the newer one marked a.txt again and
// b.txt too, and its record lost a.txt.
function twoMerges() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "task-once-")));
  dirs.push(dir);
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" }).trim();
  const commit = (files, message) => {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    git("add", ".");
    git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };
  const marked = (name) => `<<<<<<< HEAD\nours ${name}\n=======\ntheirs ${name}\n>>>>>>> other\n`;
  git("init", "-q", "-b", "main");
  commit({ "a.txt": "a\n", "b.txt": "b\n", "c.txt": "c\n" }, "base");
  const older = commit({ "a.txt": marked("a") }, "older merge, conflicts left marked");
  commit({ "a.txt": "a mended\n" }, "Mend 1");
  const newer = commit({ "a.txt": marked("a2"), "b.txt": marked("b") }, "newer merge, conflicts left marked");
  const unit = { unit: "T9b", mergeConflicts: [{ sha: older, target: "origin/main", files: ["a.txt"] }, { sha: newer, target: "origin/feat/one", files: ["b.txt"] }] };
  return { dir, git, commit, older, newer, unit };
}

describe("conflictsLeft reads the markers from the tree", () => {
  test("the files marked now go to the merge that left them on HEAD, every one of them", () => {
    const { dir, newer, unit } = twoMerges();
    assert.deepEqual(conflictsLeft(dir, unit).map(({ sha, files }) => ({ sha, files })), [{ sha: newer, files: ["a.txt", "b.txt"] }]);
  });

  test("the older merge's Mend done gets the newer merge its own Mend, never a second one for the older merge", () => {
    const { dir, newer, older, unit } = twoMerges();
    const done = { title: conflictMendTask("T9b", 1, { ...unit.mergeConflicts[0], sha: older }).title, checked: true };
    assert.equal(conflictNeedingTask(dir, unit, [done])?.sha, newer);
    const open = { title: conflictMendTask("T9b", 3, { ...unit.mergeConflicts[1], sha: newer }).title, checked: false };
    assert.equal(conflictNeedingTask(dir, unit, [done, open]), null, "the newer merge's Mend is open: nothing is added");
  });

  test("no marker left, no merge is left to mend", () => {
    const { dir, commit, unit } = twoMerges();
    commit({ "a.txt": "a both\n", "b.txt": "b both\n" }, "Mend 3");
    assert.deepEqual(conflictsLeft(dir, unit), []);
  });

  test("a merge whose one Mend is done and still marked is the human's", () => {
    const { dir, newer, unit } = twoMerges();
    const done = { title: conflictMendTask("T9b", 3, { ...unit.mergeConflicts[1], sha: newer }).title, checked: true };
    assert.equal(conflictNeedingTask(dir, unit, [done]), null);
    assert.deepEqual(conflictsPastTasks(dir, unit, [done]).map(({ sha }) => sha), [newer]);
  });
});

// One rule by what each kind of file can show. A marked file is resolved when HEAD holds no marker in it, whoever committed
// that (Progress rule 2); a file git left with no marker cannot show its resolution, so it is resolved once the Mend of its
// merge is done, the step that declares it (Progress rule 1).
function ordersConflict() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "task-once-mend-")));
  dirs.push(dir);
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" }).trim();
  const commit = (files, message) => {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    git("add", ".");
    git("commit", "-q", "--allow-empty", "-m", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  commit({ "widget.txt": "widget\n", "orders.txt": "orders\n" }, "base");
  const marked = "<<<<<<< HEAD\nours widget\n=======\ntheirs widget\n>>>>>>> origin/main\n";
  const sha = commit({ "widget.txt": marked }, "merge origin/main, conflicts left marked");
  const merge = { sha, target: "origin/main", files: ["widget.txt", "orders.txt"] };
  const unit = { unit: "orders", mergeConflicts: [merge], tasks: [] };
  const mendEnded = (head) => ({ ...unit, tasks: [{ title: conflictMendTask("orders", 1, merge).title, headSha: head }] });
  return { dir, git, commit, merge, unit, mendEnded };
}

describe("conflictsLeft: a marked file closes at HEAD, an unmarked one when its Mend is done", () => {
  test("a marked conflict resolved by a normal commit closes with no Mend task", () => {
    const { dir, commit, merge, unit } = ordersConflict();
    commit({ "widget.txt": "widget both\n" }, "orders 1 resolves the widget");

    assert.deepEqual(conflictsLeft(dir, { ...unit, mergeConflicts: [{ ...merge, files: ["widget.txt"] }] }), []);
  });

  test("an unmarked conflict stays open through own commits picked on top and a base take-in, and closes when the Mend ends", () => {
    const { dir, git, commit, unit, mendEnded } = ordersConflict();
    commit({ "widget.txt": "widget both\n" }, "orders 1, picked again on top");
    commit({ "orders.txt": "orders kept\n" }, "orders 2, picked again on top");
    git("checkout", "-q", "-b", "moved", "HEAD~2");
    const moved = commit({ "total.txt": "total\n" }, "the base moved");
    git("checkout", "-q", "main");
    git("merge", "-q", "--no-ff", "-m", "take the base in", moved);

    assert.deepEqual(conflictsLeft(dir, unit).map(({ files, unmarked }) => ({ files, unmarked })), [{ files: ["orders.txt"], unmarked: ["orders.txt"] }]);
    assert.deepEqual(conflictsLeft(dir, mendEnded(git("rev-parse", "HEAD"))), []);
  });

  test("a Mend that ends with a marker left keeps only that file open, and a human commit removing it closes the merge", () => {
    const { dir, commit, merge, mendEnded } = ordersConflict();
    const unit = mendEnded(merge.sha);
    assert.deepEqual(conflictsLeft(dir, unit).map(({ files }) => files), [["widget.txt"]]);

    commit({ "widget.txt": "widget by hand\n" }, "the human resolves the widget");

    assert.deepEqual(conflictsLeft(dir, unit), []);
  });

  test("no merge is ever open with no file in it", () => {
    const { dir, commit, merge, unit, mendEnded } = ordersConflict();
    commit({ "widget.txt": "widget both\n" }, "orders 1 resolves the widget");
    const newer = commit({ "widget.txt": "<<<<<<< HEAD\na\n=======\nb\n>>>>>>> origin/main\n" }, "newer merge marks the widget again");
    const both = { ...unit, mergeConflicts: [{ ...merge, files: ["widget.txt"] }, { sha: newer, target: "origin/main", files: ["widget.txt"] }] };

    for (const state of [both, mendEnded(merge.sha)]) assert.ok(conflictsLeft(dir, state).every(({ files }) => files.length > 0));
    assert.deepEqual(conflictsLeft(dir, both).map(({ sha }) => sha), [newer]);
  });
});

describe("mendTaskEdits: the Mends still to do, kept to what is marked now", () => {
  const older = { sha: "2eea606f".padEnd(40, "0"), target: "origin/main", files: ["a.txt"] };
  const newer = { sha: "6acbc139".padEnd(40, "1"), target: "origin/feat/one", files: ["a.txt", "b.txt"] };
  const task = (k, merge, checked = false) => {
    const { title, text } = conflictMendTask("T9b", k, merge);
    return { title, checked, body: text.split("\n").slice(2).join("\n") };
  };

  test("a Mend still to do whose merge has no marker left is retired", () => {
    assert.deepEqual(mendTaskEdits([task(1, older, true), task(3, newer)], []), [{ title: task(3, newer).title, text: null }]);
  });

  test("a Mend naming another merge is written for the merge marked now when that one has no Mend yet", () => {
    assert.deepEqual(mendTaskEdits([task(4, older)], [newer]), [{ title: task(4, older).title, text: conflictMendTask("T9b", 4, newer).text }]);
  });

  test("a Mend naming another merge is retired when the merge marked now has its Mend already, done or not", () => {
    for (const checked of [true, false]) assert.deepEqual(mendTaskEdits([task(3, newer, checked), task(4, older)], [newer]), [{ title: task(4, older).title, text: null }]);
  });

  test("a Mend whose files are not the ones marked now lists them again", () => {
    const stale = task(3, { ...newer, files: ["b.txt"] });
    assert.deepEqual(mendTaskEdits([stale], [newer]), [{ title: stale.title, text: conflictMendTask("T9b", 3, newer).text }]);
  });

  test("a Mend that lists what is marked now, and every done task, stays as it is", () => {
    assert.deepEqual(mendTaskEdits([task(1, older, true), task(3, newer)], [newer]), []);
  });

  test("the task a run is running is never retired", () => {
    assert.deepEqual(mendTaskEdits([task(3, newer)], [], { running: task(3, newer).title }), []);
  });
});

describe("settleQuestionInUnit: one answer, one rework task", () => {
  const PLAN = "# Plan\n\n## Tasks\n\n### Tracer 1: T\n\n#### PR: T9b\n\n- [ ] **Task 1: the explorations**\n";
  function unitDir(questions) {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "task-once-settle-")));
    dirs.push(dir);
    mkdirSync(join(dir, ".pairingbuddy", "run"), { recursive: true });
    mkdirSync(join(dir, "docs"));
    writeFileSync(join(dir, "docs", "plan.md"), PLAN);
    writeFileSync(join(dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "T9b", plan: "docs/plan.md", branch: "feat/t9b", base: "main", commits: [], tasks: [], questions }));
    return { dir, plan: () => readFileSync(join(dir, "docs", "plan.md"), "utf8"), unit: () => JSON.parse(readFileSync(join(dir, ".pairingbuddy", "run", "unit.json"), "utf8")) };
  }

  test("the same answer settled a second time runs as the rework already added, and no task is added", () => {
    const repo = unitDir([question(WHAT), question(ONTO)]);
    const first = settleQuestionInUnit(repo.dir, 2, "rework");
    assert.equal(first.settled, "rework");

    const second = settleQuestionInUnit(repo.dir, 1, "rework");

    assert.deepEqual(second, { settled: "rework", task: first.task, existing: true });
    assert.equal(repo.plan().match(/\*\*Rework \d+ in T9b/g).length, 1, "one rework task in the plan");
    assert.deepEqual(repo.unit().questions.map(({ settled, rework }) => [settled, rework]), [["rework", first.task], ["rework", first.task]]);
  });

  test("a rework task the plan has for the answer, ticked already, is not added again", () => {
    const { title, text } = reworkTask("T9b", 3, question(ONTO));
    const repo = unitDir([question(WHAT)]);
    writeFileSync(join(repo.dir, "docs", "plan.md"), `${PLAN}\n${text.replace("- [ ]", "- [x]")}`);

    assert.deepEqual(settleQuestionInUnit(repo.dir, 1, "rework"), { settled: "rework", task: title, existing: true });
    assert.equal(repo.plan().match(/\*\*Rework \d+ in T9b/g).length, 1);
  });

  // Live: a follow-up unit's name is its unit's and more, and the title is cut before the difference, so its Rework 1 read
  // as the unit's own Rework 1 and pb refused the plan as malformed, writing nothing. The number is the plan's next.
  test("a rework whose cut title would read as another unit's takes the plan's next number", () => {
    const name = `T9: Show the widget orders ${"of every region ".repeat(5).trim()}`;
    const other = reworkTask(name, 1, question("Rework: keep the orders sorted", { ambiguity: "How are the orders sorted?" }));
    const repo = unitDir([question(WHAT)]);
    writeFileSync(join(repo.dir, "docs", "plan.md"), `# Plan\n\n## Tasks\n\n### Tracer 1: T\n\n#### PR: ${name}\n\n${other.text}\n#### PR: ${name} follow-up\n\n- [ ] **Task 1: the orders**\n`);
    writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ ...repo.unit(), unit: `${name} follow-up` }));

    const { task } = settleQuestionInUnit(repo.dir, 1, "rework");

    assert.match(task, /^Rework 2 in /);
    assert.ok(repo.plan().includes(`**${task}**`));
  });
});

describe("removeTask: a retired task leaves the plan", () => {
  test("its box and body go, the tasks around it and one blank line between them kept", () => {
    const text = ["## Unit", "", "- [x] **Task 1**", "", "  Done.", "", "- [ ] **Mend 3**", "", "  Body.", "", "- [ ] **Task 2**", ""].join("\n");
    assert.equal(removeTask(text, "Mend 3"), ["## Unit", "", "- [x] **Task 1**", "", "  Done.", "", "- [ ] **Task 2**", ""].join("\n"));
  });

  test("a title no box has leaves the text as it is", () => {
    assert.equal(removeTask("## A\n\n- [ ] **One**\n", "Two"), "## A\n\n- [ ] **One**\n");
  });
});

describe("pendingReworks: two answers settled as one task are one round", () => {
  test("the ceiling counts the task once", () => {
    const questions = [{ settled: "rework", rework: "Rework 3 in T9b: x" }, { settled: "rework", rework: "Rework 3 in T9b: x" }];
    assert.equal(pendingReworks({ tasks: [], questions }), 1);
  });
});
