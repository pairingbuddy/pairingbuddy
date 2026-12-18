// pb's own advice is always runnable as it stands (live, 2026-12-16: unit T8c, never pushed, in a Mend code run with one
// commit. pb unit status refused "base moved, run pb unit rebase"; pb unit rebase refused "the task has 1 commit, the base
// comes in after the task ends". Each pointed at the other, and only pb human take-base broke it).
// The family, with no repo: for every state a unit's take-in verbs can meet (pushed or not, the task's commits 0 or n, a
// stage running or not, the base moved or not, a pending mend or none), every pb verb pb unit status, pb unit rebase and
// pb status --action name is accepted when run as it stands. The live case runs once through the real CLI below.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "./pb-in-process.mjs";
import { takeBaseHold, takeInStep, takeInWay } from "../../shared-node/auto-route.mjs";
import { unitStatus as baseStatus } from "../../shared-node/unit-status.mjs";
import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { env, makeRepo, pb, pushFromSecondClone } from "./cli-repo-fixture.mjs";
import { baseLedger, withIntake } from "./ledger-fixture.mjs";

// The pb verbs a text names, by their words.
const VERBS = ["unit status", "unit rebase", "status --action", "human take-base"];
const namedVerbs = (text) => VERBS.filter((verb) => new RegExp(`pb(\\.mjs)? ${verb.replace("-", "\\-")}`).test(String(text)));

// A state of the family, and the facts each verb reads in it. A pending mend is a base merge's conflicts: "marked" while a
// marker is left, "resolved" once resolved and not committed (pb unit status commits and records it before the base).
function factsOf({ pushed, commits, stageActive, moved, mend }) {
  const marked = mend === "marked" ? ["same.txt"] : [];
  const way = takeInWay({ pushed, merged: mend !== "none", own: commits });
  const run = { kind: "code", stageActive, stageName: "code-tdd", commits };
  // pb unit status commits and records a resolved mend first, with no stage running.
  const afterMend = mend === "resolved" && !stageActive ? { ...run, commits: commits + 1 } : run;
  return { marked, way, run, afterMend };
}

// What a verb answers in a state: { refused, text }. On the unit's branch with a clean tree, as the live unit was.
function answer(verb, state) {
  const { marked, way, run, afterMend } = factsOf(state);
  const where = { moved: state.moved, way, marked, onBranch: true, clean: true };
  if (verb === "status --action") return { refused: false, text: "" };
  if (verb === "human take-base") {
    const hold = takeBaseHold({ run, dirty: [], marked });
    return { refused: hold !== null, text: hold ?? "" };
  }
  if (verb === "unit status") {
    const step = takeInStep({ ...where, run: afterMend });
    if (step.do !== "recipe") return { refused: false, text: step.next ?? "" };
    const recipe = baseStatus({ unit: { branch: "unit/t8c", base: "main", baseSha: "aaa111" }, remote: "origin", baseTip: "bbb222", headContains: () => false, way }).recipe;
    return { refused: true, text: recipe };
  }
  const step = takeInStep({ ...where, run });
  return step.do === "held" ? { refused: true, text: step.why } : { refused: false, text: "" };
}

const STATES = [];
for (const pushed of [false, true]) {
  for (const commits of [0, 2]) {
    for (const stageActive of [false, true]) {
      for (const moved of [false, true]) {
        for (const mend of ["none", "marked", "resolved"]) STATES.push({ pushed, commits, stageActive, moved, mend });
      }
    }
  }
}

describe("every line pb's take-in verbs print is accepted as it stands", () => {
  for (const state of STATES) {
    const name = `pushed ${state.pushed}, ${state.commits} commits, stage ${state.stageActive ? "running" : "idle"}, base ${state.moved ? "moved" : "current"}, mend ${state.mend}`;
    test(name, () => {
      for (const verb of ["unit status", "unit rebase"]) {
        const said = answer(verb, state);
        for (const named of namedVerbs(said.text)) {
          const then = answer(named, state);
          assert.equal(then.refused, false, `pb ${verb} named pb ${named}, which refused: ${then.text}`);
        }
      }
    });
  }

  test("pb unit status itself is never refused over the base on the unit's branch with a clean tree", () => {
    for (const state of STATES) assert.equal(answer("unit status", state).refused, false, JSON.stringify(state));
  });

  test("a held take-in says when the base comes in and names only pb status --action", () => {
    const step = takeInStep({ moved: true, way: "rebase", marked: [], onBranch: true, clean: true, run: { kind: "code", stageActive: false, stageName: "", commits: 1 } });
    assert.equal(step.do, "held");
    assert.match(step.why, /after the task ends/);
    assert.deepEqual(namedVerbs(step.next), ["status --action"]);
  });
});

// The live case, through the real CLI over real git: a unit never pushed, a code run whose task has one commit of its own,
// and origin/main moved on.
const outputOf = (result) => result.stderr + result.stdout;
const unitPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "unit.json");
const ledgerPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
const readUnit = (repo) => JSON.parse(readFileSync(unitPath(repo), "utf8"));
const git = (repo, ...args) => execFileSync("git", args, { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();

function liveRepo() {
  const repo = makeRepo({ openTask: false, remote: true });
  assert.equal(pb(repo, "unit", "open", "--type", "chore", "--slug", "t8c").code, 0);
  writeFileSync(join(repo.dir, "fake.mjs"), "process.exit(0);\n");
  git(repo, "add", "fake.mjs");
  git(repo, "commit", "-q", "-m", "first task");
  const first = git(repo, "rev-parse", "HEAD");
  const task = { title: "first", stages: [], gateSources: {}, lenses: {}, headSha: first, reportSummary: null, blocking: [], attempts: {}, lessons: [], spend: null, fullSuite: { passed: true, head: first } };
  writeFileSync(unitPath(repo), `${JSON.stringify({ ...readUnit(repo), tasks: [task], commits: [first] }, null, 2)}\n`);
  writeFileSync(join(repo.dir, "work.txt"), "work\n");
  git(repo, "add", "work.txt");
  git(repo, "commit", "-q", "-m", "the mend's own commit");
  const own = git(repo, "rev-parse", "HEAD");
  mkdirSync(join(repo.dir, ".pairingbuddy", "run", "task", "artifacts"), { recursive: true });
  writeLedger(ledgerPath(repo), withIntake({
    ...baseLedger({ task: "Mend 1 in unit/t8c" }),
    configHash: createHash("sha256").update(readFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"))).digest("hex"),
    stage: { name: "intake", status: "done", runId: "r1", attempt: 1, startedAt: null },
    commits: [own],
  }));
  pushFromSecondClone(repo, "newer.txt");
  return { repo, own };
}

test("live: pb unit status takes the base in by a merge that rewrites nothing, and every verb it names is accepted", () => {
  const { repo, own } = liveRepo();

  const status = pb(repo, "unit", "status");

  assert.equal(status.code, 0, outputOf(status));
  const out = JSON.parse(status.stdout);
  assert.equal(out.status, "reconciled");
  assert.doesNotMatch(outputOf(status), /unit rebase|git rebase/);
  assert.equal(git(repo, "rev-parse", "HEAD^1"), own, "nothing was rewritten: the task's commit is the merge's first parent");
  assert.deepEqual(readLedger(ledgerPath(repo)).commits, [own]);
  for (const verb of namedVerbs(out.next)) assert.equal(pb(repo, ...verb.split(" ")).code, 0, `pb ${verb}`);

  const action = pb(repo, "status", "--action");
  assert.equal(action.code, 0, outputOf(action));
  assert.doesNotMatch(JSON.parse(action.stdout).action, /unit status|unit rebase/, "nothing is left to take in");
});
