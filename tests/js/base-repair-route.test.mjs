// A unit that finds a problem in its base unit routes the repair there (live: a follow-up unit found conflict markers
// committed on the unit it stacks on, rightly said they must be mended in that unit first, and nothing routed there). pb
// plan next adds the Mend to the base unit, sets the open unit aside waiting on it, and frees the base to be taken up next;
// once the base's branch moves past the tip the wait was set on, the unit is taken up to take the fixed base in.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { parkingAction } from "../../shared-node/park-route.mjs";
import { env, makeRepo, pb, writePlan } from "./cli-repo-fixture.mjs";

const PLAN = "docs/plan.md";
const plan = [
  "# Plan", "", "## Tasks", "", "### Tracer 1: Data", "",
  "#### PR: U6", "", "- [x] **Task A**", "",
  "#### PR: U6 follow-up", "", "Depends on: U6", "", "- [ ] **Task F**", "",
].join("\n");

const git = (repo, ...args) => execFileSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd: repo.dir, env: env(), encoding: "utf8" }).trim();
const json = (result) => {
  assert.equal(result.code, 0, result.stderr + result.stdout);
  return JSON.parse(result.stdout);
};
const parkedDir = (repo) => join(repo.dir, ".pairingbuddy", "parked");
const entries = (repo) => readdirSync(parkedDir(repo)).filter((id) => existsSync(join(parkedDir(repo), id, "parked.json"))).map((id) => JSON.parse(readFileSync(join(parkedDir(repo), id, "parked.json"), "utf8")));

// U6 committed conflict markers when it took its own base in, and is parked (held, as the session held it); the follow-up
// is open, stacked on U6's local branch, with the markers in its tree from U6.
const RED = (head) => ({ passed: false, head, failing: [{ runner: "fake", exitCode: 1, timedOut: false, failures: ["tests/a.mjs::totals add up"], excerpt: "FAILED totals add up" }] });

function followUpOnMarkedBase({ red = false } = {}) {
  const repo = makeRepo({ openTask: false, remote: true });
  writePlan(repo, plan);
  const trunk = git(repo, "rev-parse", "--abbrev-ref", "HEAD");
  git(repo, "switch", "-q", "-c", "u6");
  writeFileSync(join(repo.dir, "notes.txt"), red ? "totals\n" : "<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> u5\n");
  git(repo, "add", "notes.txt");
  git(repo, "commit", "-q", "-m", red ? "u6 work" : "merge u5 into u6, conflicts marked");
  const marked = git(repo, "rev-parse", "HEAD");
  git(repo, "switch", "-q", trunk);
  const dir = join(parkedDir(repo), "001-u6");
  mkdirSync(join(dir, ".pairingbuddy", "run"), { recursive: true });
  writeFileSync(join(dir, "parked.json"), JSON.stringify({ id: "001-u6", unit: "U6", plan: PLAN, kind: "aside", branch: "u6", base: trunk, head: marked, greenSha: marked, hold: { reason: "the human waits to see the base repair", at: "2026-01-01T00:00:00.000Z", why: null }, why: "held: the human waits to see the base repair" }));
  writeFileSync(join(dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "U6", plan: PLAN, branch: "u6", base: trunk, tasks: [{ title: "Task A", headSha: marked, ...(red ? { fullSuite: RED(marked) } : {}) }], commits: [marked], ...(red ? {} : { mergeConflicts: [{ sha: marked, target: "u5", files: ["notes.txt"] }] }) }));
  const next = json(pb(repo, "plan", "next", PLAN));
  assert.equal(next.next?.title, "Task F", JSON.stringify(next));
  json(pb(repo, "unit", "open", "--type", "chore", "--slug", "follow", "--plan", PLAN));
  const unit = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8"));
  assert.equal(unit.stackedOn?.unit, "U6", JSON.stringify(unit));
  return { repo, marked, trunk };
}

test("conflict markers committed on the base unit get a Mend in the base unit, not in the unit that found them", () => {
  const { repo, marked } = followUpOnMarkedBase();

  const said = json(pb(repo, "plan", "next", PLAN));

  const text = readFileSync(join(repo.dir, PLAN), "utf8");
  const u6 = text.slice(text.indexOf("#### PR: U6\n"), text.indexOf("#### PR: U6 follow-up"));
  const follow = text.slice(text.indexOf("#### PR: U6 follow-up"));
  assert.match(u6, new RegExp(`Mend 1 in U6: resolve the conflicts the merge of u5 left at ${marked.slice(0, 7)}`));
  assert.doesNotMatch(follow, /Mend/);
  assert.equal(said.repairInBase?.unit, "U6", JSON.stringify(said));
  assert.match(said.action ?? said.next ?? "", /status --action/);
});

test("a full suite that fails on the base unit's own tip gets its Mend in the base unit", () => {
  const { repo, marked } = followUpOnMarkedBase({ red: true });
  const path = join(repo.dir, ".pairingbuddy", "run", "unit.json");
  const head = git(repo, "rev-parse", "HEAD");
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), tasks: [{ title: "Task F", headSha: head, fullSuite: RED(head) }] }));

  const said = json(pb(repo, "plan", "next", PLAN));

  const text = readFileSync(join(repo.dir, PLAN), "utf8");
  const u6 = text.slice(text.indexOf("#### PR: U6\n"), text.indexOf("#### PR: U6 follow-up"));
  assert.match(u6, new RegExp(`Mend 1 in U6: the full suite fails at HEAD ${marked.slice(0, 7)}`));
  assert.equal(said.repairInBase?.unit, "U6", JSON.stringify(said));
});

test("a red suite in the unit alone stays the unit's own", () => {
  const { repo } = followUpOnMarkedBase({ red: true });
  const unitDir = join(parkedDir(repo), "001-u6", ".pairingbuddy", "run", "unit.json");
  const baseUnit = JSON.parse(readFileSync(unitDir, "utf8"));
  writeFileSync(unitDir, JSON.stringify({ ...baseUnit, tasks: [{ ...baseUnit.tasks[0], fullSuite: { passed: true, head: baseUnit.tasks[0].headSha } }] }));
  const path = join(repo.dir, ".pairingbuddy", "run", "unit.json");
  const head = git(repo, "rev-parse", "HEAD");
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), tasks: [{ title: "Task F", headSha: head, fullSuite: RED(head) }] }));

  const said = pb(repo, "plan", "next", PLAN);

  assert.equal(JSON.parse(said.stdout || "{}").repairInBase, undefined, said.stdout + said.stderr);
  assert.doesNotMatch(readFileSync(join(repo.dir, PLAN), "utf8"), /Mend \d+ in U6:/);
});

test("the unit that found them waits on the base, which is freed and taken up next", () => {
  const { repo } = followUpOnMarkedBase();

  json(pb(repo, "plan", "next", PLAN));

  assert.equal(existsSync(join(repo.dir, ".pairingbuddy", "run", "unit.json")), false, "the follow-up is set aside");
  const follow = entries(repo).find(({ unit }) => unit === "U6 follow-up");
  assert.match(follow.hold?.reason ?? "", /U6/);
  assert.equal(typeof follow.hold?.baseTip, "string", "the wait records the base tip it was set on");
  const base = entries(repo).find(({ unit }) => unit === "U6");
  assert.equal(base.hold, undefined, "pb added the work the base waited for, so its hold goes");
  assert.match(parkingAction(repo.dir, null, null, { auto: true }).action, /unit switch 001-u6/);
});

test("once the base's branch moves past the tip the wait was set on, the unit is taken up to take the fixed base in", () => {
  const { repo, trunk } = followUpOnMarkedBase();
  json(pb(repo, "plan", "next", PLAN));
  const follow = entries(repo).find(({ unit }) => unit === "U6 follow-up");
  execFileSync("rm", ["-rf", join(parkedDir(repo), "001-u6")]);
  git(repo, "switch", "-q", "u6");
  writeFileSync(join(repo.dir, "notes.txt"), "ours\ntheirs\n");
  git(repo, "commit", "-q", "-am", "mend the markers");
  git(repo, "switch", "-q", trunk);

  assert.match(parkingAction(repo.dir, null, null, { auto: true }).action, new RegExp(`unit switch ${follow.id}`));
});
