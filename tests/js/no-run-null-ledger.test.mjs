// With no run open (a task end has just removed it) the ledger the parking rule reads is null. Under auto, with a unit
// open whose task is done and parked units waiting, pb status --action must name the step that opens the unit's publish
// run so it goes out as a draft: never crash on the null ledger, and never set the finished unit aside for a parked one.
// Synthetic records, real temp repos.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

import { isPublishRun, isRefreshRun, writeLedger } from "../../shared-node/ledger.mjs";
import { processStart } from "../../shared-node/owner-process.mjs";
import { parkingAction, parkingFacts } from "../../shared-node/park-route.mjs";
import { recordSessionMode } from "../../shared-node/session-mode.mjs";
import { baseLedger } from "./ledger-fixture.mjs";
import { builtOnce, env, ignorePlan, makeRepo, pbWithEnv } from "./cli-repo-fixture.mjs";

const SID = "session-no-run-null";
const LIVE = { v: 1, pid: process.pid, start: processStart(process.pid), host: hostname() };
const asSession = { CLAUDE_CODE_SESSION_ID: SID, PAIRINGBUDDY_GATE_POLICY: "" };

const git = (dir, ...args) => execFileSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8", env: env() }).trim();
const parkedDir = (dir, id) => join(dir, ".pairingbuddy", "parked", id);
const parkedRun = (dir, id) => join(parkedDir(dir, id), ".pairingbuddy", "run");

const publishLedger = (unit) => ({
  ...baseLedger({ task: unit }),
  kind: "publish",
  taskType: "publish",
  policy: { mode: "default", source: "permission_mode" },
  stage: { name: "pr-draft", status: "done", runId: "r1", attempt: 1 },
  stages: [{ name: "pr-draft", status: "done" }],
  needsHuman: { gate: "G:publish", reason: "the pull request waits for the human's approval", seq: 4 },
});

const PARKED = ["Alpha", "Beta", "Gamma"];
const idOf = (unit, n) => `00${n + 1}-${unit.toLowerCase()}`;

// Three parked publish units, and the open unit "Delta" on its own branch with its one task done and no run open.
const fixture = builtOnce(() => {
  const repo = makeRepo({ openTask: false });
  const main = git(repo.dir, "branch", "--show-current");
  ignorePlan(repo.dir, ".pairingbuddy/");
  mkdirSync(join(repo.dir, ".pairingbuddy", "parked"), { recursive: true });
  writeFileSync(join(repo.dir, ".pairingbuddy", "parked", ".gitignore"), "*\n");
  const commitOn = (unit) => {
    const branch = `unit/${unit.toLowerCase()}`;
    git(repo.dir, "switch", "-q", "-c", branch, main);
    writeFileSync(join(repo.dir, `${unit}.txt`), `${unit}\n`);
    git(repo.dir, "add", `${unit}.txt`);
    git(repo.dir, "commit", "-q", "-m", unit);
    return { branch, head: git(repo.dir, "rev-parse", "HEAD") };
  };
  PARKED.forEach((unit, n) => {
    const id = idOf(unit, n);
    const { branch, head } = commitOn(unit);
    mkdirSync(join(parkedRun(repo.dir, id), "task"), { recursive: true });
    writeLedger(join(parkedRun(repo.dir, id), "task", "ledger.json"), publishLedger(unit));
    writeFileSync(join(parkedRun(repo.dir, id), "unit.json"), JSON.stringify({ unit, branch, base: main, tasks: [] }));
    writeFileSync(join(parkedDir(repo.dir, id), "parked.json"), JSON.stringify({ id, unit, kind: "publish", plan: null, branch, head, why: "its pull request waits for the human's approval", place: n + 1 }));
  });
  git(repo.dir, "switch", "-q", main);
  const { branch, head } = commitOn("Delta");
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "Delta", branch, base: main, tasks: [{ title: "Task 1: Delta", headSha: head }] }));
  return { repo };
});

const record = (dir) => recordSessionMode(dir, { session_id: SID, permission_mode: "auto" }, { env: {}, process: LIVE });

test("isPublishRun reads a null ledger (no run open) as not a publish run", () => {
  assert.equal(isPublishRun(null), false);
  assert.equal(isPublishRun(undefined), false);
});

test("isRefreshRun reads a null ledger (no run open) as not a refresh run", () => {
  assert.equal(isRefreshRun(null), false);
  assert.equal(isRefreshRun(undefined), false);
});

test("parkingFacts with no run open, a finished unit and parked units under auto: the open unit is pb's own draft to send", () => {
  const { repo } = fixture();

  const facts = parkingFacts(repo.dir, null, null, { auto: true });

  assert.equal(facts.active.unit, "Delta");
  assert.equal(facts.active.busy, false);
  assert.equal(facts.active.approved, true);
  assert.equal(facts.entries.length, PARKED.length);
});

test("parkingAction with no run open and a finished unit under auto leaves the publish step standing, not a parked switch", () => {
  const { repo } = fixture();

  assert.equal(parkingAction(repo.dir, null, null, { auto: true }), null);
});

test("pb status --action with no run open and a finished unit under auto names opening its publish run, and does not crash", () => {
  const { repo } = fixture();
  record(repo.dir);

  const said = pbWithEnv(repo, asSession, "status", "--action", "--json");

  assert.equal(said.code, 0, `${said.stderr}${said.stdout}`);
  const { action } = JSON.parse(said.stdout);
  assert.match(action, /run open --kind publish/, action);
  assert.doesNotMatch(action, /unit switch/, action);
});
