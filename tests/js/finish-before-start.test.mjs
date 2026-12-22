// Finish before starting (live, 2026-12-16: "Looking at the plan it seems it is jumping around, starting work on several
// tracer bullets but not finishing anything"). With units parked for the human the plan went on, so unit after unit opened
// and nothing merged. At the cap on unfinished units (open + parked, default 100, git-config.json unfinished_units) pb status
// --action does not open the plan's next unit: it takes up an unfinished one pb can move, else the run waits on the human and
// says so, and the night watch takes that wait as the end of what can go on, not a session that keeps stalling.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { writeLedger } from "../../shared-node/ledger.mjs";
import { entryFacts } from "../../shared-node/parked.mjs";
import { parsePlan } from "../../shared-node/plan.mjs";
import { watchGate } from "../../shared-node/watch.mjs";
import { baseLedger } from "./ledger-fixture.mjs";
import { makeRepo, pb, pbWithEnv, writePlan } from "./cli-repo-fixture.mjs";

const PLAN_PATH = "docs/plan.md";
const unitLines = (name, task, depends) => [`### Tracer ${name}: ${name}`, "", `#### PR: ${name}`, "", ...(depends ? [`Depends on: ${depends}`, ""] : []), `- [ ] **${task}**`, "", `  Build ${name}.`, ""];
const PLAN = ["# Plan", "", "## Tasks", "", ...unitLines("U1", "Task 1"), ...unitLines("U2", "Task 2"), ...unitLines("U3", "Task 3", "U2"), ...unitLines("New", "Task 4")].join("\n");

const gateWait = { gate: "G:type", reason: "the human decides at G:type", seq: 1, askedAt: "2026-12-16T10:00:00.000Z" };
const parkedRun = (dir, id) => join(dir, ".pairingbuddy", "parked", id, ".pairingbuddy", "run");

// No unit open and the given units parked, each a decision at G:type unless answered; the plan's New unit depends on none.
// The cap is set to 3, as git-config.json may set it; the default is 100.
function repoWith(parked, gitConfig = { unfinished_units: 3 }) {
  const repo = makeRepo({ openTask: false, remote: true });
  writePlan(repo, PLAN);
  const branch = execFileSync("git", ["branch", "--show-current"], { cwd: repo.dir, encoding: "utf8" }).trim();
  for (const [i, { unit, answered = false }] of parked.entries()) {
    const id = `00${i + 1}-${unit.toLowerCase()}`;
    mkdirSync(join(parkedRun(repo.dir, id), "task"), { recursive: true });
    writeLedger(join(parkedRun(repo.dir, id), "task", "ledger.json"), { ...baseLedger({ task: unit }), stage: { name: "intake", status: "done", runId: "r1", attempt: 1 }, needsHuman: answered ? null : gateWait });
    writeFileSync(join(parkedRun(repo.dir, id), "unit.json"), JSON.stringify({ unit, plan: PLAN_PATH, branch, base: "main", tasks: [] }));
    writeFileSync(join(repo.dir, ".pairingbuddy", "parked", id, "parked.json"), JSON.stringify({ unit, plan: PLAN_PATH, branch, kind: "decision", why: "it waits for the human at G:type", id, place: i + 1 }));
  }
  if (gitConfig) writeFileSync(join(repo.dir, ".pairingbuddy", "git-config.json"), JSON.stringify(gitConfig));
  return repo;
}

const json = (result) => {
  assert.equal(result.code, 0, `exit 0: ${result.stderr}${result.stdout}`);
  return JSON.parse(result.stdout);
};
const THREE = [{ unit: "U1" }, { unit: "U2" }, { unit: "U3" }];

test("at the cap with every unfinished unit waiting on the human, pb status --action waits and opens no new unit", () => {
  const repo = repoWith(THREE);

  const status = json(pb(repo, "status", "--action", "--json"));

  assert.match(status.action, /3 units wait for you; no new unit until one finishes/);
  assert.match(status.action, /\/pb-questions/);
  assert.doesNotMatch(status.action, /plan next/, "the plan's next unit is not opened");
  assert.equal(status.humanHolds, true);
});

test("under auto the cap's wait is where nothing can go on: the night watch ends on it instead of resuming a stalled session", () => {
  const repo = repoWith(THREE);

  const status = json(pbWithEnv(repo, { PAIRINGBUDDY_GATE_POLICY: "auto" }, "status", "--action", "--json"));

  assert.match(status.action, /no new unit until one finishes/);
  assert.equal(status.nothingCanGoOn, true);
  assert.equal(watchGate(status), "done");
});

test("below a cap git-config.json raises, the plan's next unit opens as before", () => {
  const repo = repoWith(THREE, { unfinished_units: 4 });

  const status = json(pb(repo, "status", "--action", "--json"));

  assert.match(status.action, /plan next docs\/plan\.md/);
  assert.match(status.action, /"Task 4"/);
});

test("at the cap an answered unit is taken up first, the one a later unit depends on before the others", () => {
  const repo = repoWith([{ unit: "U1", answered: true }, { unit: "U2", answered: true }, { unit: "U3" }]);

  const status = json(pb(repo, "status", "--action", "--json"));

  assert.match(status.action, /unit switch 002-u2\b/, status.action);
});

test("pb plan next --dry-run shows the cap and why no new unit opens; pb plan next and pb unit open --plan refuse", () => {
  const repo = repoWith(THREE);

  const dry = json(pb(repo, "plan", "next", PLAN_PATH, "--dry-run"));
  assert.deepEqual({ ...dry.cap, reason: undefined }, { count: 3, cap: 3, holds: true, reason: undefined });
  assert.match(dry.cap.reason, /3 units are unfinished, at the cap of 3/);

  const next = pb(repo, "plan", "next", PLAN_PATH);
  assert.notEqual(next.code, 0, "pb plan next opens no new unit at the cap");
  assert.match(`${next.stderr}${next.stdout}`, /no new unit opens until one finishes/);

  const open = pb(repo, "unit", "open", "--type", "feat", "--slug", "new", "--plan", PLAN_PATH);
  assert.notEqual(open.code, 0, "pb unit open --plan opens no new unit at the cap");
  assert.match(`${open.stderr}${open.stdout}`, /no new unit opens until one finishes/);
});

test("a parked unit's facts say what work it needs, whether later units depend on it, and whether it was only queued", () => {
  const root = mkdtempSync(join(tmpdir(), "facts-"));
  const { units, problems } = parsePlan(["# Plan", "", "## Tasks", "", "### Tracer 1: Work", "", "#### PR: A", "", "- [x] **Task 1**", "- [ ] **Mend 1 in A: resolve the conflicts**", "", "#### PR: B", "", "- [ ] **Rework 1 in B: what should change**", "", "#### PR: C", "", "Depends on: A", "", "- [ ] **Task 2**", ""].join("\n"));
  assert.deepEqual(problems, []);

  assert.equal(entryFacts(root, { id: "001-a", unit: "A", kind: "publish", branch: "a" }, units).work, "mend");
  assert.equal(entryFacts(root, { id: "002-b", unit: "B", kind: "publish", branch: "b" }, units).work, "rework");
  assert.equal(entryFacts(root, { id: "001-a", unit: "A", kind: "publish", branch: "a" }, units).dependents, 1);
  assert.equal(entryFacts(root, { id: "002-b", unit: "B", kind: "publish", branch: "b" }, units).dependents, 0);
  assert.equal(entryFacts(root, { id: "003-c", unit: "C", kind: "human-task", branch: null }, units).queued, true);
  assert.equal(entryFacts(root, { id: "001-a", unit: "A", kind: "decision", branch: "a" }, units).queued, undefined);
});
