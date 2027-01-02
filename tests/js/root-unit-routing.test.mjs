// The parking rule over real parked entries: units held because the unit under them is not published wait on that root by
// name, pb takes the root up first under auto (live: one early unit stopped, and the units stacked on it, directly or
// through each other, were each held "until it is published" while nothing routed back to it), and once the unit a held
// unit stacks on is published, pb takes the held unit up once to go on.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { writeLedger } from "../../shared-node/ledger.mjs";
import { parkingAction, parkingFacts } from "../../shared-node/park-route.mjs";
import { pbBuild } from "../../shared-node/pb-build.mjs";
import { stepKey } from "../../shared-node/parked-view.mjs";
import { baseLedger, withIntake } from "./ledger-fixture.mjs";
import { env, makeRepo, pb, writePlan } from "./cli-repo-fixture.mjs";

const PLAN = "docs/plan.md";
const plan = [
  "# Plan", "", "## Tasks", "", "### Tracer 1: Data", "",
  "#### PR: U2", "", "- [x] **Task A**", "", "- [ ] **Task B**", "",
  "#### PR: U3", "", "Depends on: U2", "", "- [x] **Task C**", "",
  "#### PR: U4", "", "Depends on: U3", "", "- [x] **Task D**", "",
  "#### PR: U7", "", "- [ ] **Task E**", "",
].join("\n");

const git = (repo, ...args) => execFileSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
const AUTO = { mode: "auto", source: "permission_mode" };
const STOP = { code: "step-failed", reason: "step-failed: a step came back with nothing usable", why: "a step came back with nothing usable", seq: 9 };

function parkEntry(repo, id, entry, ledger = null, policy = AUTO) {
  const dir = join(repo.dir, ".pairingbuddy", "parked", id);
  mkdirSync(join(dir, ".pairingbuddy", "run", "task"), { recursive: true });
  writeFileSync(join(dir, "parked.json"), JSON.stringify({ plan: PLAN, ...entry, id }));
  writeFileSync(join(dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: entry.unit, plan: PLAN, branch: entry.branch, base: entry.base, tasks: [{ title: "Task A", headSha: entry.head, fullSuite: { passed: true, head: entry.head } }], commits: [] }));
  if (ledger !== null) writeLedger(join(dir, ".pairingbuddy", "run", "task", "ledger.json"), withIntake({ ...baseLedger({ task: "Task B" }), policy, ...ledger }));
}

// U2 stopped with nothing a retry changes; U3 stacks on it and was refused its publish; U4 stacks on U3 and is held.
function stack({ policy = AUTO } = {}) {
  const repo = makeRepo({ openTask: false });
  writePlan(repo, plan);
  const head = git(repo, "rev-parse", "HEAD");
  for (const branch of ["u2", "u3", "u4"]) git(repo, "branch", branch);
  parkEntry(repo, "001-u2", { unit: "U2", kind: "decision", branch: "u2", base: "main", head, why: "its run stopped: a step came back with nothing usable", pbBuild: pbBuild(), greenSha: head }, { stop: STOP, stage: { name: "code-tdd", status: "failed", runId: "wf_1", attempt: 1 } }, policy);
  parkEntry(repo, "002-u3", { unit: "U3", kind: "decision", branch: "u3", base: "u2", head, stackedOn: { unit: "U2", branch: "u2", local: true }, held: true, selfFault: true, failure: "pb publish refused: not published", failureKey: "refused:pr-draft", offered: ["failure:refused:pr-draft"], pbBuild: pbBuild() }, {}, policy);
  parkEntry(repo, "003-u4", { unit: "U4", kind: "aside", branch: "u4", base: "u3", head, stackedOn: { unit: "U3", branch: "u3", local: true }, hold: { reason: "the human wants to see U3 first", at: "2026-01-01T00:00:00.000Z", why: null }, why: "held: the human wants to see U3 first" });
  return repo;
}

test("under auto pb takes the stopped root up first, to settle it, before the plan's next unit", () => {
  const repo = stack();

  const said = parkingAction(repo.dir, null, null, { auto: true });

  assert.equal(said.do, "switch", said.action);
  assert.match(said.action, /unit switch 001-u2/);
});

test("pb unit switch settles the stopped root past its stop, so it goes on to publish its green work as a draft", () => {
  const repo = stack();

  const switched = pb(repo, "unit", "switch", "001-u2");

  assert.equal(switched.code, 0, switched.stderr + switched.stdout);
  const out = JSON.parse(switched.stdout);
  assert.equal(out.settled?.as, "publish", switched.stdout);
  assert.match(out.next, /publish its green work as a draft/);
});

test("the units on the root wait on it by name, and none is settled or sent out in vain", () => {
  const repo = stack();

  const { entries } = parkingFacts(repo.dir, null, null, { auto: true });
  const u3 = entries.find(({ unit }) => unit === "U3");
  const u4 = entries.find(({ unit }) => unit === "U4");

  assert.equal(u3.settles, undefined);
  assert.equal(u3.waiting, true);
  assert.equal(u3.waitsOn, "U2");
  assert.equal(u4.waiting, true);
});

test("with a human present the stopped root waits for them, and the plan goes on", () => {
  const repo = stack({ policy: { mode: "default", source: "permission_mode" } });

  assert.equal(parkingAction(repo.dir, null, null, { auto: false }).do, "plan-next");
});

test("once the unit it stacks on is published, the unit refused for it is taken up once, and a held one too", () => {
  const repo = stack();
  const entryPath = (id) => join(repo.dir, ".pairingbuddy", "parked", id, "parked.json");
  const published = (id, parent) => {
    const entry = JSON.parse(readFileSync(entryPath(id), "utf8"));
    writeFileSync(entryPath(id), JSON.stringify({ ...entry, stackedOn: { unit: parent, pr: "https://example.test/pull/2", branch: entry.base }, parentPublished: { unit: parent, pr: "https://example.test/pull/2", at: "2026-01-02T00:00:00.000Z" } }));
  };
  execFileSync("rm", ["-rf", join(repo.dir, ".pairingbuddy", "parked", "001-u2")]);
  published("002-u3", "U2");

  const said = parkingAction(repo.dir, null, null, { auto: true });
  assert.match(said.action, /unit switch 002-u3/, said.action);
  assert.match(said.action, /published now/);

  const entry = JSON.parse(readFileSync(entryPath("002-u3"), "utf8"));
  writeFileSync(entryPath("002-u3"), JSON.stringify({ ...entry, offered: [...entry.offered, "parent-published:https://example.test/pull/2"] }));
  assert.doesNotMatch(parkingAction(repo.dir, null, null, { auto: true }).action, /published now/, "taken up once for it");

  // U3, stuck on its own refusal and now on a published base, is pb's to settle first (progress rule 4).
  assert.match(parkingAction(repo.dir, null, null, { auto: true }).action, /unit switch 002-u3/);
  const settled = JSON.parse(readFileSync(entryPath("002-u3"), "utf8"));
  writeFileSync(entryPath("002-u3"), JSON.stringify({ ...settled, offered: [...settled.offered, stepKey("settle", settled, pbBuild())] }));
  published("003-u4", "U3");
  assert.match(parkingAction(repo.dir, null, null, { auto: true }).action, /unit switch 003-u4/, "a hold of the session's lifts once too");
});

test("pb unit switch takes a held unit whose parent is published up, and names the base take-in first", () => {
  const repo = makeRepo({ openTask: false, remote: true });
  assert.equal(pb(repo, "unit", "open", "--type", "chore", "--slug", "child").code, 0);
  writeFileSync(join(repo.dir, "own.txt"), "own\n");
  git(repo, "add", "own.txt");
  git(repo, "commit", "-q", "-m", "own work");
  const parked = pb(repo, "unit", "park", "--hold", "it stacks on an unpublished unit");
  assert.equal(parked.code, 0, parked.stderr + parked.stdout);
  const id = JSON.parse(parked.stdout).parked;
  const path = join(repo.dir, ".pairingbuddy", "parked", id, "parked.json");
  const entry = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(path, JSON.stringify({ ...entry, stackedOn: { unit: "U2", pr: "https://example.test/pull/2", branch: entry.base }, parentPublished: { unit: "U2", pr: "https://example.test/pull/2", at: "2026-01-02T00:00:00.000Z" } }));

  const switched = pb(repo, "unit", "switch", id);

  assert.equal(switched.code, 0, switched.stderr + switched.stdout);
  const next = JSON.parse(switched.stdout).next;
  assert.match(next, /unit status/);
  assert.match(next, /"U2", the unit it stacks on, is published now/);
});

// What holds the plan has one answer, the plan's picker (Progress rule 3): a unit done before pb (every box ticked, no PR:
// line) holds nothing, so pb asks no one to accept it, and a published unit's task left to do is work, not a hold. While a
// unit waits on the human, pb status names the plan's next work past both, as pb plan next does.
test("a held unit waits, and status names the plan's next work past a done legacy unit, in a published unit", () => {
  const repo = makeRepo({ openTask: false });
  writePlan(repo, [
    "# Plan", "", "## Tasks", "", "### Tracer 1: Orders", "",
    "#### PR: Held", "", "- [x] **Task 60**", "", "- [ ] **Task 61**", "",
    "#### PR: Done", "", "- [x] **Task 62**", "",
    "#### PR: Orders", "", "PR: https://example.test/pull/7 branch: orders", "", "- [x] **Task 64**", "", "- [ ] **Task 65**", "",
    "#### PR: Widget", "", "- [ ] **Task 70**", "",
  ].join("\n"));
  const head = git(repo, "rev-parse", "HEAD");
  git(repo, "branch", "held");
  parkEntry(repo, "001-held", { unit: "Held", kind: "aside", branch: "held", base: "main", head, hold: { reason: "the human wants to see it first", at: "2026-01-01T00:00:00.000Z", why: null }, why: "held: the human wants to see it first" });

  const said = parkingAction(repo.dir, null, null, { auto: false });

  assert.equal(said.do, "plan-next", said.action);
  assert.match(said.action, /"Task 65"/);
  assert.equal(JSON.parse(pb(repo, "plan", "next", PLAN).stdout).next.title, "Task 65", "pb plan next names the same work");
});
