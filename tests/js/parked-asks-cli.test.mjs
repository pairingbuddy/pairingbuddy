// The wiring of the asks about parked units, one test per rule: pb decides what it can before it asks (pb changed since
// the stop: it takes the unit up once more on its own), and the real question behind a set-aside unit is answered with its
// real answer (a line only the human types, run for the unit once its run is back).
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { baseLedger } from "./ledger-fixture.mjs";
import { builtOnce, ignorePlan, makeRepo, pbWithEnv } from "./cli-repo-fixture.mjs";

const parkedDir = (dir, id) => join(dir, ".pairingbuddy", "parked", id);
const parkedRun = (dir, id) => join(parkedDir(dir, id), ".pairingbuddy", "run");

// No unit open; one parked unit, as pb unit park leaves it on the build "build-a".
// mend: the unit's base merge (at HEAD, its markers resolved) is the one its run's task mends, as Mend 2.
const fixture = builtOnce(({ entry, ledger, refusal, mend = false }) => {
  const repo = makeRepo({ openTask: false });
  const branch = execFileSync("git", ["branch", "--show-current"], { cwd: repo.dir, encoding: "utf8" }).trim();
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo.dir, encoding: "utf8" }).trim();
  const { id } = entry;
  mkdirSync(join(parkedRun(repo.dir, id), "task"), { recursive: true });
  writeFileSync(join(repo.dir, ".pairingbuddy", "parked", ".gitignore"), "*\n");
  ignorePlan(repo.dir, ".pairingbuddy/test-config.json");
  const task = mend ? `Mend 2 in ${entry.unit}: resolve the conflicts the merge of origin/main left at ${head.slice(0, 7)}` : entry.unit;
  writeLedger(join(parkedRun(repo.dir, id), "task", "ledger.json"), { ...baseLedger({ task }), stage: { name: "intake", status: "done", runId: "r1", attempt: 1 }, ...ledger });
  const merges = mend ? { mergeConflicts: [{ sha: head, target: "origin/main", files: ["app.mjs"] }] } : {};
  writeFileSync(join(parkedRun(repo.dir, id), "unit.json"), JSON.stringify({ unit: entry.unit, branch, base: "main", tasks: [], ...merges }));
  if (refusal) writeFileSync(join(parkedRun(repo.dir, id), "human-wait.json"), JSON.stringify(refusal));
  writeFileSync(join(parkedDir(repo.dir, id), "parked.json"), JSON.stringify({ plan: null, branch, why: null, place: 1, pbBuild: "build-a", ...entry }));
  return { repo };
});

const STOPPED = { entry: { id: "001-t9b", unit: "T9b", kind: "decision" }, ledger: { stop: { code: "step-failed", reason: "step-failed: the runner broke", seq: 1 } } };
const action = (repo, build) => JSON.parse(pbWithEnv(repo, { PB_BUILD: build }, "status", "--action", "--json").stdout).action;

test("pb takes a stopped parked unit up once more on its own when pb changed since the stop, and asks only on the same pb", () => {
  const { repo } = fixture(STOPPED);

  assert.match(action(repo, "build-a"), /wait on the human|waits on the human/, "the same pb replays the stop: the human decides");
  const rebuilt = action(repo, "build-b");
  assert.match(rebuilt, /unit switch 001-t9b\b/);
  assert.match(rebuilt, /pb itself changed since it stopped/);

  const said = pbWithEnv(repo, { PB_BUILD: "build-b" }, "unit", "switch", "001-t9b");

  assert.equal(said.code, 0, `${said.stderr}${said.stdout}`);
  assert.equal(JSON.parse(said.stdout).rebuilt, true);
  assert.equal(readLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json")).stop, null, "the stop is cleared, as go-on clears it");
});

const LINE_HELD = {
  entry: { id: "002-t9a", unit: "T9a One exploration", kind: "decision", held: true, failure: "pb handed the human a line only they type" },
  ledger: {},
  refusal: { verb: "test", message: "test-config.json changed since the run pinned it: type ! pb human accept", lines: ["!pb human accept"], at: "2026-12-16T10:00:00.000Z" },
};

test("a unit set aside on a line only the human types takes that line's answer, and pb runs the line when it takes the unit up", () => {
  const { repo } = fixture(LINE_HELD);

  const answered = pbWithEnv(repo, { PB_BUILD: "build-a" }, "human", "parked", "002-t9a", "accept");
  assert.equal(answered.code, 0, `${answered.stderr}${answered.stdout}`);
  assert.deepEqual(JSON.parse(readFileSync(join(parkedDir(repo.dir, "002-t9a"), "parked.json"), "utf8")).then, ["accept"]);

  const switched = pbWithEnv(repo, { PB_BUILD: "build-a" }, "unit", "switch", "002-t9a");

  assert.equal(switched.code, 0, `${switched.stderr}${switched.stdout}`);
  const { then } = JSON.parse(switched.stdout);
  assert.equal(then.line, "pb human accept", "the picked line ran, in the unit's own run");
  assert.ok(then.ok === true || /nothing to accept/.test(then.refused), JSON.stringify(then));
});

test("go-on is no answer pb lists for a stop a rerun repeats on the same pb", () => {
  const { repo } = fixture(STOPPED);

  const listed = JSON.parse(pbWithEnv(repo, { PB_BUILD: "build-a" }, "human", "parked", "list").stdout).parked;

  assert.deepEqual(listed[0].answers, []);
});

test("a unit held on a line the human answered with words is taken up and not parked again on the same line", () => {
  const { repo } = fixture(LINE_HELD);
  const auto = { PB_BUILD: "build-a", PAIRINGBUDDY_GATE_POLICY: "auto" };
  const answered = pbWithEnv(repo, auto, "human", "parked", "002-t9a", "go-on", "carry on without the new config");
  assert.equal(answered.code, 0, `${answered.stderr}${answered.stdout}`);
  assert.match(JSON.parse(pbWithEnv(repo, auto, "status", "--action", "--json").stdout).action, /unit switch 002-t9a\b/);

  const switched = pbWithEnv(repo, auto, "unit", "switch", "002-t9a");

  assert.equal(switched.code, 0, `${switched.stderr}${switched.stdout}`);
  const after = JSON.parse(pbWithEnv(repo, auto, "status", "--action", "--json").stdout).action;
  assert.doesNotMatch(after, /unit park|Nothing can go on|a line only (the human|they) types?/, after);
});

// Live, 2026-12-17: a code conflict's Mend, opened before pb pinned Mend types, was classified unsure and parked at G:type.
test("a unit parked at G:type on a Mend whose type pb pins is taken up, and goes on along the Mend route with no answer", () => {
  const atType = { kind: "code", taskType: "refactoring", stages: [{ name: "intake", status: "done", attempt: 1 }], needsHuman: { gate: "G:type", reason: "the classifier is unsure", seq: 3 } };
  const { repo } = fixture({ entry: { id: "003-t8b", unit: "T8b", kind: "decision" }, ledger: atType, mend: true });
  const auto = { PB_BUILD: "build-a", PAIRINGBUDDY_GATE_POLICY: "auto" };
  assert.match(JSON.parse(pbWithEnv(repo, auto, "status", "--action", "--json").stdout).action, /unit switch 003-t8b\b/);

  const switched = pbWithEnv(repo, auto, "unit", "switch", "003-t8b");

  assert.equal(switched.code, 0, `${switched.stderr}${switched.stdout}`);
  const ledger = readLedger(join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json"));
  assert.equal(ledger.taskType, "code_mend");
  assert.equal(ledger.needsHuman, null);
  const after = JSON.parse(pbWithEnv(repo, auto, "status", "--action", "--json").stdout).action;
  assert.doesNotMatch(after, /unit park|Nothing can go on/, after);
});
