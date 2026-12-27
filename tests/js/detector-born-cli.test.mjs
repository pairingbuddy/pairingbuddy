// Scenario (pb gap 17), through the real CLI: T11w's merge took the base in well, yet a question the false "dropped base
// work" alarm raised earlier (question 9, from the restore task's final review) survived the detector fix. pb never settles
// it into a rework, never runs a rework already settled from it, and drops that rework's task from the plan: each is
// retired with a note, since the detector no longer fires at HEAD.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { env, ignorePlan, makeRepo, pb, pushFromSecondClone } from "./cli-repo-fixture.mjs";

const outputOf = (result) => result.stderr + result.stdout;
const unitPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "unit.json");
const readUnit = (repo) => JSON.parse(readFileSync(unitPath(repo), "utf8"));
const writeUnit = (repo, unit) => writeFileSync(unitPath(repo), `${JSON.stringify(unit, null, 2)}\n`);
const git = (repo, ...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
const PLAN_PATH = ".pairingbuddy/plan.md";

const taskRecord = (head) => ({ title: "Task B", stages: [], gateSources: {}, lenses: {}, headSha: head, reportSummary: null, blocking: [], attempts: {}, lessons: [], spend: null, fullSuite: { passed: true, head } });

// A unit with one ended task whose branch took the moved base in by a good merge: nothing was dropped. Question 9 as T11w's
// unit holds it: raised by the review of the restore task the false alarm added for that merge, answered by pb as rework.
function unitWithStaleQuestion({ settled = {}, plan = null } = {}) {
  const repo = makeRepo({ openTask: false, remote: true });
  assert.equal(pb(repo, "unit", "open", "--type", "chore", "--slug", "worktrees").code, 0);
  writeFileSync(join(repo.dir, "own.txt"), "own\n");
  git(repo, "add", "own.txt");
  git(repo, "commit", "-q", "-m", "first task");
  const own = git(repo, "rev-parse", "HEAD");
  pushFromSecondClone(repo, "base1.txt");
  git(repo, "fetch", "-q", "origin");
  git(repo, "merge", "-q", "--no-edit", "origin/main");
  const merge = git(repo, "rev-parse", "HEAD");
  const restore = `Restore the base's work the merge ${merge.slice(0, 7)} dropped`;
  const question = {
    gate: "G:task-end", task: restore, step: "the final review",
    ambiguity: `${restore} left 2 problems to rework: Listed files not shown to match the base. Should they be reworked?`,
    options: ["Rework them in this unit", "Leave them as they are"], act: { answer: "Rework them in this unit", does: "rework" },
    answer: "Rework them in this unit", answeredBy: "pb", answeredAt: "2026-12-26T20:03:09.244Z", ...settled,
  };
  if (plan !== null) {
    writeFileSync(join(repo.dir, PLAN_PATH), plan);
    ignorePlan(repo.dir, PLAN_PATH);
  }
  const unit = readUnit(repo);
  writeUnit(repo, { ...unit, ...(plan === null ? { unit: null, plan: null } : { unit: "Second", plan: PLAN_PATH }), tasks: [taskRecord(own)], commits: [own], questions: [question] });
  return { repo, merge, restore };
}

describe("a question the false alarm raised, once the detector no longer fires", () => {
  test("is retired with a note when the session settles it, and no rework is added", () => {
    const { repo } = unitWithStaleQuestion();

    const result = pb(repo, "question", "settle", "1", "--rework");

    assert.equal(result.code, 0, outputOf(result));
    assert.equal(JSON.parse(result.stdout).settled, "retired", result.stdout);
    const [q] = readUnit(repo).questions;
    assert.equal(q.settled, "retired");
    assert.match(q.retired, /no longer finds that the merge/);
    assert.equal(q.rework, undefined, "no rework task was added");
  });

  const REWORK = "Rework 4 in worktrees: Restore the base's work dropped left 2 problems";

  test("a rework settled from it before the fix is never the unit's next step", () => {
    const { repo } = unitWithStaleQuestion({ settled: { settled: "rework", rework: REWORK } });

    const result = pb(repo, "run", "open", "--kind", "code");

    assert.doesNotMatch(outputOf(result), /Rework 4/, outputOf(result));
    const [q] = readUnit(repo).questions;
    assert.equal(q.settled, "retired", "pb retired it at the run's open, before any task was read");
    assert.equal(q.rework, REWORK, "the record keeps which task it was");
  });

  test("pb status never names that rework as the unit's next step", () => {
    const { repo } = unitWithStaleQuestion({ settled: { settled: "rework", rework: REWORK } });

    const result = pb(repo, "status", "--action");

    assert.doesNotMatch(outputOf(result), /Rework 4/, outputOf(result));
  });

  test("a plan's task for that rework leaves the plan at pb plan next", () => {
    const plan = ["# Plan", "", "## Tasks", "", "### Tracer 1: Data", "", "#### PR: Second", "", "- [x] **Task B**", "", "  Build the second part.", "", `- [ ] **${REWORK}**`, "", "  **Goal:** Change the work already done.", "", "- [ ] **Task C**", "", "  Build the third part.", ""].join("\n");
    const { repo } = unitWithStaleQuestion({ settled: { settled: "rework", rework: REWORK }, plan });

    const result = pb(repo, "plan", "next", PLAN_PATH);

    assert.doesNotMatch(readFileSync(join(repo.dir, PLAN_PATH), "utf8"), /Rework 4/, outputOf(result));
    assert.match(readFileSync(join(repo.dir, PLAN_PATH), "utf8"), /Task C/, "the rest of the plan stays");
    assert.equal(readUnit(repo).questions[0].settled, "retired");
  });
});
