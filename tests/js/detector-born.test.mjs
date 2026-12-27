// Scenario (pb gap 17): a question or rework that comes from a detector (a merge that dropped the base's work, conflicts a
// merge left marked) carries the detector's key, and once the detector no longer fires at HEAD pb retires it with a note
// before it runs. Live, 2026-12-26: #385 fixed the false "dropped base work" alarm on T11w's merge 8beccae, but question 9,
// raised by the review of the restore task that alarm added, survived and was settled into Rework 4, which would restore
// files the merge never dropped. Pure rules, then the detector read from real temp repos.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CONFLICT_MEND, DROPPED_BASE, detectorFires, detectorKeyOf, detectorKeyOfTitle, retireStale, stampDetector, staleRestoreTasks } from "../../shared-node/detector-born.mjs";
import { pendingRework } from "../../shared-node/questions.mjs";
import { deferQuestionsInUnit } from "../../shared-node/unit-files.mjs";
import { violations } from "./schema-check.mjs";

const MERGE = "8beccae44118aaaabbbbccccddddeeeeffff0000";
const RESTORE = "Restore the base's work the merge 8beccae dropped";
const MEND = "Mend 2 in T12c1 Guardian and solo-progress: resolve the conflicts the merge of origin/feature/deterministic-workflows left at c77897f";
const AT = "2026-12-27T10:00:00.000Z";

const restoreKey = { detector: DROPPED_BASE, sha: "8beccae" };
const never = () => false;
const always = () => true;

// Question 9 as T11w's unit holds it: raised by the restore task's final review, answered by pb.
const question9 = (over = {}) => ({
  gate: "G:task-end",
  task: RESTORE,
  step: "the final review",
  ambiguity: "Restore the base's work the merge 8beccae dropped left 2 problems to rework: Listed files not shown to match the base. Should they be reworked?",
  answer: "Rework them in this unit",
  answeredBy: "pb",
  answeredAt: "2026-12-26T20:03:09.244Z",
  ...over,
});

describe("the detector's key", () => {
  test("a restore task's title names the dropped-base detector and its merge", () => {
    assert.deepEqual(detectorKeyOfTitle(RESTORE), restoreKey);
    assert.deepEqual(detectorKeyOfTitle(`${RESTORE}\n\n**Goal:** bring the base's work back`), restoreKey, "only the title counts");
  });

  test("a conflict Mend's title names the conflict detector and its merge", () => {
    assert.deepEqual(detectorKeyOfTitle(MEND), { detector: CONFLICT_MEND, sha: "c77897f" });
  });

  test("any other task names no detector", () => {
    assert.equal(detectorKeyOfTitle("Task 3: export the table"), null);
    assert.equal(detectorKeyOfTitle(undefined), null);
  });

  test("a question raised while its task's detector fires carries the key; one raised once it stopped carries none", () => {
    assert.deepEqual(stampDetector(RESTORE, always), restoreKey);
    assert.equal(stampDetector(RESTORE, never), null, "a restore that already brought the work back: its review stands on its own");
    assert.equal(stampDetector(MEND, never), null, "a Mend's review of its own resolution is no detector's question");
    assert.equal(stampDetector("Task 3: export the table", always), null);
  });

  test("a question's key is the one it carries, else a restore task's own (a question an older pb raised)", () => {
    assert.deepEqual(detectorKeyOf({ task: "anything", detector: restoreKey }), restoreKey);
    assert.deepEqual(detectorKeyOf(question9()), restoreKey);
    assert.equal(detectorKeyOf({ task: MEND, ambiguity: "Is the resolution right?" }), null, "a Mend question is the detector's only when stamped");
  });
});

describe("retiring what a detector raised once it no longer fires", () => {
  test("question 9, answered and not settled yet, is retired with a note before it becomes a rework", () => {
    const unit = { unit: "T11w", tasks: [], questions: [question9({ settled: undefined })] };

    const { unit: after, retired } = retireStale(unit, { fires: never, at: AT });

    assert.deepEqual(retired.map(({ n }) => n), [1]);
    const [q] = after.questions;
    assert.equal(q.settled, "retired");
    assert.match(q.retired, /dropped-base-work/);
    assert.match(q.retired, /8beccae/);
    assert.match(q.retired, /no longer/);
    assert.equal(pendingRework(after), null, "nothing is left to run");
  });

  test("a rework settled from it that no task ran yet is retired too, and named so the plan drops its task", () => {
    const rework = "Rework 4 in feat/worktrees-by-default: Restore the base's work the merge 8beccae dropped left 2 pro…";
    const unit = { unit: "T11w", tasks: [], questions: [question9({ settled: "rework", rework })] };
    assert.equal(pendingRework(unit)?.description, rework, "before: the rework is the unit's next step");

    const { unit: after, retired } = retireStale(unit, { fires: never, at: AT });

    assert.deepEqual(retired, [{ n: 1, rework }]);
    assert.equal(after.questions[0].settled, "retired");
    assert.equal(after.questions[0].rework, rework, "the record keeps which task it was");
    assert.equal(pendingRework(after), null);
  });

  test("a retired question is a question the unit's schema allows", () => {
    const schema = JSON.parse(readFileSync(new URL("../../contracts/schemas/unit.schema.json", import.meta.url), "utf8"));
    const { unit: after } = retireStale({ questions: [question9()] }, { fires: never, at: AT });

    assert.deepEqual(violations(schema.properties.questions, after.questions), []);
  });

  test("an unanswered question is retired with pb's answer, so it no longer waits on the human", () => {
    const { unit: after } = retireStale({ questions: [question9({ answer: undefined, answeredBy: undefined, answeredAt: undefined })] }, { fires: never, at: AT });

    assert.equal(after.questions[0].answeredBy, "pb");
    assert.match(after.questions[0].answer, /^Retired:/);
  });

  const untouched = {
    "the detector still fires": { question: question9(), fires: always },
    "the question is no detector's": { question: question9({ task: "Task 3: export the table" }), fires: never },
    "it was settled keep": { question: question9({ settled: "keep" }), fires: never },
    "its rework ran already": { question: question9({ settled: "rework", rework: "Rework 4 in U: done" }), fires: never, tasks: [{ title: "Rework 4 in U: done" }] },
    "its rework is the task running now": { question: question9({ settled: "rework", rework: "Rework 4 in U: now" }), fires: never, running: "Rework 4 in U: now" },
  };
  for (const [what, { question, fires, tasks = [], running = null }] of Object.entries(untouched)) {
    test(`nothing is retired when ${what}`, () => {
      const unit = { tasks, questions: [question] };

      const { unit: after, retired } = retireStale(unit, { fires, running, at: AT });

      assert.deepEqual(retired, []);
      assert.equal(after, unit);
    });
  }

  test("the key is read against the unit's questions one by one: only the stale one goes", () => {
    const fires = (key) => key.sha === "1234567";
    const live = question9({ task: "Restore the base's work the merge 1234567 dropped", settled: undefined });
    const unit = { questions: [question9({ settled: undefined }), live] };

    const { unit: after, retired } = retireStale(unit, { fires, at: AT });

    assert.deepEqual(retired.map(({ n }) => n), [1]);
    assert.equal(after.questions[1], live);
  });

  test("a plan's restore task no run took yet goes once its merge no longer drops anything", () => {
    const tasks = [{ title: RESTORE, checked: false }, { title: "Restore the base's work the merge 1234567 dropped", checked: false }, { title: "Task 3", checked: false }];

    assert.deepEqual(staleRestoreTasks(tasks, { fires: (key) => key.sha === "1234567" }), [RESTORE]);
    assert.deepEqual(staleRestoreTasks(tasks, { fires: never, running: RESTORE }), ["Restore the base's work the merge 1234567 dropped"], "never the task running now");
    assert.deepEqual(staleRestoreTasks([{ title: RESTORE, checked: true }], { fires: never }), [], "a done one stays");
  });
});

// ---------- the detector read at HEAD ----------

const ISOLATED = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

function repo() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pb-detector-")));
  const git = (...args) => execFileSync("git", args, { cwd: dir, env: ISOLATED, encoding: "utf8" }).trim();
  const write = (file, text) => writeFileSync(join(dir, file), text);
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  git("config", "commit.gpgsign", "false");
  write("a.txt", "a\n");
  git("add", ".");
  git("commit", "-q", "-m", "start");
  const fork = git("rev-parse", "HEAD");
  git("switch", "-q", "-c", "unit");
  write("u.txt", "unit\n");
  git("add", ".");
  git("commit", "-q", "-m", "unit work");
  git("switch", "-q", "main");
  write("base.txt", "base\n");
  git("add", ".");
  git("commit", "-q", "-m", "base work");
  git("switch", "-q", "unit");
  return { dir, git, write, fork };
}

describe("whether the detector fires at HEAD", () => {
  test("dropped base work: a merge that kept no base change fires; a good merge does not", () => {
    const dropped = repo();
    dropped.git("merge", "-q", "-s", "ours", "--no-edit", "main");
    const bad = dropped.git("rev-parse", "HEAD");
    assert.equal(detectorFires(dropped.dir, { baseSha: dropped.fork }, { detector: DROPPED_BASE, sha: bad.slice(0, 7) }), true);

    const good = repo();
    good.git("merge", "-q", "--no-edit", "main");
    const kept = good.git("rev-parse", "HEAD");
    assert.equal(detectorFires(good.dir, { baseSha: good.fork }, { detector: DROPPED_BASE, sha: kept.slice(0, 7) }), false, "the false alarm, fixed: nothing to restore");
  });

  test("conflicts: markers of the merge still in HEAD fire; resolved, they do not", () => {
    const { dir, git, write } = repo();
    const merge = git("rev-parse", "HEAD");
    write("a.txt", "<<<<<<< ours\na\n=======\nb\n>>>>>>> theirs\n");
    git("commit", "-q", "-am", "left marked");
    const unit = { mergeConflicts: [{ sha: merge, files: ["a.txt"] }] };
    const key = { detector: CONFLICT_MEND, sha: merge.slice(0, 7) };
    assert.equal(detectorFires(dir, unit, key), true);

    write("a.txt", "a and b\n");
    git("commit", "-q", "-am", "resolved");
    assert.equal(detectorFires(dir, unit, key), false);
    assert.equal(detectorFires(dir, { mergeConflicts: [] }, key), false, "a merge the unit has no record of fires nothing");
  });
});

describe("a question raised in a detector's task", () => {
  const raise = (r, task) => {
    mkdirSync(join(r.dir, ".pairingbuddy", "run"), { recursive: true });
    writeFileSync(join(r.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "U", branch: "unit", baseSha: r.fork, tasks: [], questions: [] }));
    const doubt = { step: "the final review", ambiguity: "Left 1 problem to rework. Should it be reworked?", options: ["Rework them in this unit", "Leave them as they are"], act: { answer: "Rework them in this unit", does: "rework" } };
    deferQuestionsInUnit(r.dir, { gate: "G:task-end", task, doubts: [doubt] });
    return JSON.parse(readFileSync(join(r.dir, ".pairingbuddy", "run", "unit.json"), "utf8")).questions[0];
  };

  test("carries the key while the merge still drops the base's work", () => {
    const dropped = repo();
    dropped.git("merge", "-q", "-s", "ours", "--no-edit", "main");
    const bad = dropped.git("rev-parse", "HEAD").slice(0, 7);

    assert.deepEqual(raise(dropped, `Restore the base's work the merge ${bad} dropped`).detector, { detector: DROPPED_BASE, sha: bad });
  });

  test("carries none once the merge drops nothing", () => {
    const good = repo();
    good.git("merge", "-q", "--no-edit", "main");
    const kept = good.git("rev-parse", "HEAD").slice(0, 7);

    assert.equal(raise(good, `Restore the base's work the merge ${kept} dropped`).detector, undefined);
  });
});
