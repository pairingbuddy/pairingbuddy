// The wiring of the futile-rerun rule and of parking a stopped run, one test per rule, real CLI on a repo with an open unit
// and a code run under auto (live, 2026-12-17, T12a Mend 2: code-config stopped with commit-plan-unusable, pb offered
// attempts 2 and 3 on the same inputs, and pb unit park refused the stopped run as "a task is running").
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { readLedger, updateLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { readStageInputs } from "../../shared-node/stage-inputs.mjs";
import { sha256 } from "./tap-fixture.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const CONFIG_TEXT = '{"runners":{}}\n';
const BUILD = "build-a";
const TASK = "Mend 2 in T12a: resolve the conflicts";

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@e", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@e" } }).trim();

const UNUSABLE = { reason: "step-failed: the config change changed nothing", seq: 1, code: "step-failed" };

// A repo with one commit, an open unit and a run under auto whose code-config stage started on the inputs as they stand.
function makeRepo(over = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "futile-")));
  tempDirs.push(dir);
  git(dir, "init", "-q", "-b", "feat/x");
  writeFileSync(join(dir, ".gitignore"), ".pairingbuddy/\n");
  writeFileSync(join(dir, "src.mjs"), "seed\n");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "seed");
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), CONFIG_TEXT);
  writeFileSync(join(dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "T12a", branch: "feat/x", base: "main", baseSha: git(dir, "rev-parse", "HEAD"), tasks: [], commits: [] }));
  const previous = process.env.PB_BUILD;
  process.env.PB_BUILD = BUILD;
  const inputs = readStageInputs(dir, TASK);
  if (previous === undefined) delete process.env.PB_BUILD;
  else process.env.PB_BUILD = previous;
  const stage = { name: "code-config", status: "active", runId: "wf_cfg", attempt: 1, startedAt: null, inputs };
  writeLedger(join(taskDir, "ledger.json"), {
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType: "config_change",
    owner: { sessionId: "s", lastSeen: new Date().toISOString() }, task: TASK, plan: { path: "", title: "" }, configHash: sha256(CONFIG_TEXT),
    policy: { mode: "auto", source: "permission_mode" }, tree: { at: {} },
    stage, stages: [stage], gates: {}, tests: {}, commits: [], retries: {}, spend: { agents: 0, tokens: 0 },
    stop: UNUSABLE, needsHuman: null, ...over,
  });
  return { dir, ledgerPath: join(taskDir, "ledger.json") };
}

const cleanEnv = (extra = {}) => {
  const { PAIRINGBUDDY_GATE_POLICY: _p, CLAUDE_CODE_ENTRYPOINT: _e, ...env } = process.env;
  return { ...env, CLAUDE_PLUGIN_ROOT: ROOT, PAIRINGBUDDY_SOLO: "", PB_BUILD: BUILD, ...extra };
};

function pb(repo, ...args) {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: repo.dir, env: cleanEnv(), encoding: "utf8" });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

const action = (repo) => JSON.parse(pb(repo, "status", "--action", "--json").stdout).action;
const parkedEntry = (repo) => {
  const dir = join(repo.dir, ".pairingbuddy", "parked");
  const id = readdirSync(dir).find((name) => existsSync(join(dir, name, "parked.json")));
  return JSON.parse(readFileSync(join(dir, id, "parked.json"), "utf8"));
};

test("a stage stopped on pb's own refusal with nothing changed gets no other attempt: it is parked with the stop and why", () => {
  const repo = makeRepo();

  const said = action(repo);

  assert.doesNotMatch(said, /stage fail/, "no rerun is offered");
  assert.match(said, /unit park/);
  assert.match(said, /nothing changed since the last try/);
  const parked = pb(repo, "unit", "park");
  assert.equal(parked.code, 0, `${parked.stderr}${parked.stdout}`);
  const entry = parkedEntry(repo);
  assert.equal(entry.kind, "decision");
  assert.equal(entry.futile.code, "step-failed");
  assert.notEqual(entry.selfFault, true, "pb does not take it up again on its own on the same inputs");
  const listed = JSON.parse(pb(repo, "human", "parked", "list").stdout).parked[0];
  assert.ok(!listed.answers.some((line) => /go-on\b/.test(line)), "Go on is not offered: it would replay the refusal");
  assert.match(action(repo), /\/pb-questions/);
});

test("a stage stopped tests-red at the same HEAD and tree gets no other try: the rule holds whatever the stop code", () => {
  const repo = makeRepo({ stop: { reason: "tests-red: the full suite fails", seq: 1, code: "tests-red", why: "final check: the suite shrank" } });

  const said = action(repo);

  assert.doesNotMatch(said, /stage fail/, "no rerun is offered");
  assert.match(said, /nothing changed since the last try: final check: the suite shrank/);
  assert.match(said, /unit park/);
});

test("the same stop is rerun once an input changed (here the human's guidance)", () => {
  const repo = makeRepo();
  writeFileSync(join(repo.dir, ".pairingbuddy", "human-guidance.json"), JSON.stringify({ guidance: [{ text: "the merge already resolved it" }] }));

  assert.match(action(repo), /stage fail/);
});

// Live, 2026-12-25: the session recommended the one-line fix at a tests-red stop, pb took it, and the stage was run again;
// the rerun must carry the rework and never be judged a try on the same inputs.
test("a recommendation pb takes at a held stop is a changed input: the stage runs again with it in its task, never parked", () => {
  const repo = makeRepo({ stop: { reason: "tests-red: the full suite fails", seq: 1, code: "tests-red" } });
  assert.match(action(repo), /unit park/, "with nothing changed the stop parks");

  const took = pb(repo, "question", "add", "--recommend", "Point the test at docs/decisions/0008-x.md", "--text", "The suite is red on one test still on the renumbered path");

  assert.equal(took.code, 0, took.stderr);
  assert.match(JSON.parse(took.stdout.trim().split("\n").at(-1)).action, /stage runs again/);
  assert.match(readLedger(repo.ledgerPath).task, /Point the test at docs\/decisions\/0008-x\.md/, "the rework is in the task the rerun reads");
  const said = action(repo);
  assert.doesNotMatch(said, /unit park|nothing changed since the last try/, said);
});

test("the same stop is rerun once the environment changed: packages installed, which git ignores", () => {
  const repo = makeRepo();
  writeFileSync(join(repo.dir, ".git", "info", "exclude"), "node_modules/\n");
  mkdirSync(join(repo.dir, "node_modules", ".bin"), { recursive: true });
  writeFileSync(join(repo.dir, "node_modules", ".bin", "runner"), "");

  assert.match(action(repo), /stage fail/);
});

test("without auto, the stop names that a rerun is futile and how to set the unit aside", () => {
  const repo = makeRepo({ policy: { mode: "default", source: "constant" } });

  const said = action(repo);

  assert.match(said, /nothing changed since the last try/);
  assert.match(said, /unit park/);
});

test("a stopped run is parkable once its stop was cleared and no stage runs, and the park records the stop", () => {
  const repo = makeRepo();
  assert.equal(pb(repo, "stage", "fail").code, 0);
  assert.equal(readLedger(repo.ledgerPath).stop, null);

  assert.doesNotMatch(action(repo), /attempt 2/, "the futile attempt 2 is not offered after the clear either");
  const parked = pb(repo, "unit", "park");

  assert.equal(parked.code, 0, `${parked.stderr}${parked.stdout}`);
  const entry = parkedEntry(repo);
  assert.equal(entry.kind, "decision");
  assert.equal(entry.stopRecord.code, "step-failed");
  assert.equal(entry.held, true);
});

test("a run whose stage is still running is not parked", () => {
  const repo = makeRepo({ stop: null });
  updateLedger(repo.ledgerPath, (ledger) => ({ ...ledger, stage: { ...ledger.stage, startedAt: new Date().toISOString() } }));

  const parked = pb(repo, "unit", "park");

  assert.notEqual(parked.code, 0);
  assert.match(parked.stderr, /a stage is running/);
});
