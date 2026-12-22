// A plan's base branch through the real CLI, with a local bare repo as origin. Git branch work is pb's, never a [HUMAN]
// task (live: a plan asked the human to create a feature branch, push it and point the PR base at it). The plan names
// its base with one line; pb plan next and pb unit open wait for the human to type pb human base <step>, which creates
// the branch, merges main into it, or opens its landing pull request. The rules are tested in plan-base.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "./pb-in-process.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { env, makeRepo, pb, pbWithEnv, pushFromSecondClone, writePlan } from "./cli-repo-fixture.mjs";
import { FAKE_PR_URL, flagValues, installGhShim } from "./gh-shim-fixture.mjs";

const PLAN_PATH = "docs/plan.md";
const outputOf = (result) => result.stderr + result.stdout;
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env: env(), encoding: "utf8" }).trim();
const remoteTip = (repo, branch) => {
  try {
    return git(repo.remoteDir, "rev-parse", "--verify", `refs/heads/${branch}`);
  } catch {
    return null;
  }
};
const planText = ({ base = "Base branch: feature/widgets", done = false, human = null } = {}) => [
  "# Plan: Widgets", "", base, "", "## Tasks", "",
  "### TB1: Add widget", "",
  ...(done ? ["PR: https://github.com/example/repo/pull/3", ""] : []),
  ...(human ? [`- [ ] **Task 1: [HUMAN] ${human.title}**`, "", `  ${human.body}`, ""] : []),
  `- [${done ? "x" : " "}] **Task 2: Add widget**`, "", "  Build the widget.", "", "  Type: config_change", "",
].join("\n");

function pushToBranch(repo, branch, file, content) {
  const clone = join(repo.dir, "..", `${repo.dir.split("/").pop()}-${branch.replace("/", "-")}`);
  execFileSync("git", ["clone", "-q", "-b", branch, repo.remoteDir, clone], { env: env() });
  writeFileSync(join(clone, file), content);
  git(clone, "add", file);
  git(clone, "-c", "user.name=Other", "-c", "user.email=o@example.com", "commit", "-q", "-m", `add ${file}`);
  git(clone, "push", "-q", "origin", branch);
}

function repoWith(plan) {
  const repo = makeRepo({ openTask: false, remote: true });
  writePlan(repo, plan);
  return repo;
}

test("a plan whose base branch is not on the remote waits for the human to approve pb creating it", () => {
  const repo = repoWith(planText());

  const next = pb(repo, "plan", "next", PLAN_PATH);
  const open = pb(repo, "unit", "open", "--type", "chore", "--slug", "widget", "--plan", PLAN_PATH);

  assert.notEqual(next.code, 0);
  assert.match(outputOf(next), /pb creates feature\/widgets from main and pushes it to origin/);
  assert.match(outputOf(next), /"Create the base" in \/pb-questions/);
  assert.notEqual(open.code, 0);
  assert.match(outputOf(open), /"Create the base" in \/pb-questions/);
  assert.equal(remoteTip(repo, "feature/widgets"), null, "nothing was pushed before the human approved");
});

test("pb human base create pushes the base from main, and the plan's unit opens on it", () => {
  const repo = repoWith(planText());

  const created = pb(repo, "human", "base", "create", "--plan", PLAN_PATH);
  const open = pb(repo, "unit", "open", "--type", "chore", "--slug", "widget", "--plan", PLAN_PATH);

  assert.equal(created.code, 0, outputOf(created));
  assert.equal(remoteTip(repo, "feature/widgets"), remoteTip(repo, "main"));
  assert.equal(open.code, 0, outputOf(open));
  const unit = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8"));
  assert.equal(unit.base, "feature/widgets");
  assert.equal(unit.planBase, "feature/widgets");
});

test("when main moves on, the plan waits for the human to approve pb merging main into the base, and goes on after", () => {
  const repo = repoWith(planText());
  assert.equal(pb(repo, "human", "base", "create", "--plan", PLAN_PATH).code, 0);
  const newMain = pushFromSecondClone(repo, "newer.txt");
  const head = git(repo.dir, "rev-parse", "HEAD");

  const waits = pb(repo, "plan", "next", PLAN_PATH);
  const updated = pb(repo, "human", "base", "update", "--plan", PLAN_PATH);
  const next = pb(repo, "plan", "next", PLAN_PATH);

  assert.notEqual(waits.code, 0);
  assert.match(outputOf(waits), /pb merges main into feature\/widgets and pushes it to origin/);
  assert.match(outputOf(waits), /"Update the base" in \/pb-questions/);
  assert.equal(updated.code, 0, outputOf(updated));
  const tip = remoteTip(repo, "feature/widgets");
  assert.equal(git(repo.remoteDir, "merge-base", "--is-ancestor", newMain, tip), "", "main's new tip is in the base");
  assert.equal(git(repo.dir, "rev-parse", "HEAD"), head, "the human's branch is not touched");
  assert.equal(next.code, 0, outputOf(next));
  assert.equal(JSON.parse(next.stdout).next.title, "Task 2: Add widget");
});

// Branch work is pb's (#279): a trunk merge git cannot settle takes the mend route a unit's base merge takes. pb opens a
// unit on a branch of its own from the base, with the merge's conflicts marked and recorded, whose next task is the Mend;
// its pull request into the base, approved at G:publish, carries the resolved merge. Nothing is pushed to the base.
test("a merge of main into the base that conflicts opens a Mend on a branch of its own, and pushes nothing", () => {
  const repo = repoWith(planText());
  assert.equal(pb(repo, "human", "base", "create", "--plan", PLAN_PATH).code, 0);
  pushToBranch(repo, "feature/widgets", "clash.txt", "base\n");
  pushFromSecondClone(repo, "clash.txt", "main\n");
  const before = remoteTip(repo, "feature/widgets");

  const updated = pb(repo, "human", "base", "update", "--plan", PLAN_PATH);

  assert.equal(updated.code, 0, outputOf(updated));
  assert.match(outputOf(updated), /conflicts in clash\.txt/);
  assert.equal(remoteTip(repo, "feature/widgets"), before, "nothing was pushed to the base");
  const unit = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8"));
  assert.equal(unit.base, "feature/widgets", "the Mend's pull request goes into the base");
  assert.deepEqual(unit.mergeConflicts.map(({ files }) => files), [["clash.txt"]], "the conflicts are recorded, as a unit's base merge records them");
  assert.equal(git(repo.dir, "branch", "--show-current"), unit.branch);
  const status = JSON.parse(pb(repo, "status", "--action").stdout);
  assert.match(status.action, /Mend|conflict/i, status.action);
});

test("once the plan's code is done, pb human base land opens the base's pull request into main and records it", () => {
  const repo = repoWith(planText({ done: true }));
  git(repo.dir, "push", "-q", "origin", "main:refs/heads/feature/widgets");
  const clone = join(repo.dir, "..", `${repo.dir.split("/").pop()}-other`);
  execFileSync("git", ["clone", "-q", "-b", "feature/widgets", repo.remoteDir, clone], { env: env() });
  git(clone, "-c", "user.name=Other", "-c", "user.email=o@example.com", "commit", "-q", "--allow-empty", "-m", "widget");
  git(clone, "push", "-q", "origin", "feature/widgets");
  const shim = installGhShim();

  const waits = pbWithEnv(repo, shim.env(), "plan", "next", PLAN_PATH);
  const landed = pbWithEnv(repo, shim.env(), "human", "base", "land", "--plan", PLAN_PATH);
  const after = pbWithEnv(repo, shim.env(), "plan", "next", PLAN_PATH);

  assert.match(outputOf(waits), /"Land the base" in \/pb-questions/);
  assert.equal(landed.code, 0, outputOf(landed));
  const [create] = shim.prCreates();
  assert.deepEqual(flagValues(create.argv, "--base"), ["main"]);
  assert.deepEqual(flagValues(create.argv, "--head"), ["feature/widgets"]);
  assert.match(readFileSync(join(repo.dir, PLAN_PATH), "utf8"), new RegExp(`Base branch: feature/widgets\nBase PR: ${FAKE_PR_URL}`));
  assert.doesNotMatch(outputOf(after), /Land the base/, "the landing PR is opened once");
});

test("an older plan's [HUMAN] task to create and push a branch does not block: the stop says pb does it and how", () => {
  const repo = repoWith(planText({ base: "", human: { title: "Create the feature branch", body: "Create feature/widgets from main, push it and point the PR base at it." } }));

  const next = pb(repo, "plan", "next", PLAN_PATH);

  assert.match(outputOf(next), /Base branch: <name>/);
  assert.match(outputOf(next), /approves it in \/pb-questions, which shows what it pushes and why/);
  assert.match(outputOf(next), /"Skip task 1" in \/pb-questions/);
});
