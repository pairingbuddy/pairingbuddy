// Scenario: a stage's tries are enforced, not only shown (live, 2026-12-17, a Mend's config stage: its third attempt's stop
// said "rerun 3 of 3", and after pb stage fail pb status --action offered attempt 4). Every failed run pb stage fail closes
// counts against the stage's STALL_AFTER (shared-node/auto-route.mjs); once they are spent pb status offers no attempt, the
// unit is set aside as a decision with the cleared stop as its evidence, and the gate refuses a start past the cap. Real CLI
// and the real gate hook.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { parkedEntries } from "../../shared-node/parked.mjs";
import { STALL_AFTER } from "../../shared-node/auto-route.mjs";
import { sha256 } from "./tap-fixture.mjs";
import { pbJson } from "./pb-json.mjs";
import { runGate } from "./gate-harness.mjs";
import { CONFIG, makeLedger, stageCall, withRepo } from "./workflow-fixture.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const CONFIG_TEXT = '{"runners":{}}\n';
const SESSION = "night-session";

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@e", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@e" } }).trim();

const STAGES = [{ name: "intake", status: "done", attempt: 1 }, { name: "code-scenarios", status: "done", attempt: 1 }];
const STEP_FAILED = { reason: "step-failed: a step of the stage failed past its retries", seq: 1, code: "step-failed" };
const active = (attempt) => ({ name: "code-tdd", status: "active", runId: `wf_${attempt}`, attempt, startedAt: null });
// The stage as pb stage fail leaves its last try: failed, its stop cleared and kept on its record.
const failed = (attempt) => ({ name: "code-tdd", status: "failed", runId: `wf_${attempt}`, attempt, startedAt: null });
const failedRecord = (attempt) => ({ ...failed(attempt), clearedStop: STEP_FAILED.reason, clearedCode: STEP_FAILED.code });

function makeRepo({ mode = "auto", ...over } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "stage-tries-")));
  tempDirs.push(dir);
  git(dir, "init", "-q", "-b", "feat/x");
  writeFileSync(join(dir, ".gitignore"), ".pairingbuddy/\n");
  writeFileSync(join(dir, "src.mjs"), "seed\n");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "seed");
  const taskDir = join(dir, ".pairingbuddy", "run", "task");
  mkdirSync(join(taskDir, "artifacts"), { recursive: true });
  writeFileSync(join(dir, ".pairingbuddy", "test-config.json"), CONFIG_TEXT);
  writeFileSync(join(dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "T1a", branch: "feat/x", base: "main", baseSha: git(dir, "rev-parse", "HEAD"), tasks: [], commits: [] }));
  writeLedger(join(taskDir, "ledger.json"), {
    v: 1, seq: 0, sha: "0".repeat(64), kind: "code", taskType: "bug_fix",
    owner: { sessionId: SESSION, lastSeen: new Date().toISOString() }, task: "Task 9: Rounding", plan: { path: "", title: "" }, configHash: sha256(CONFIG_TEXT),
    policy: { mode, source: "permission_mode" }, tree: { at: {} },
    stage: active(1), stages: [...STAGES, active(1)], gates: { "G:type": { source: "auto" }, "G:scenarios": { source: "auto" } }, tests: {}, commits: [], retries: {}, spend: { agents: 0, tokens: 0 },
    stop: null, needsHuman: null, ...over,
  });
  return { dir, taskDir, ledgerPath: join(taskDir, "ledger.json") };
}

// The run as the live one stood: the stage failed on its last try, its stop cleared, and the next attempt named.
const spentRun = (options = {}) => makeRepo({ stage: failed(STALL_AFTER), stages: [...STAGES, failedRecord(STALL_AFTER)], stopsCleared: { "code-tdd": STALL_AFTER }, ...options });

const cleanEnv = () => {
  const { PAIRINGBUDDY_GATE_POLICY: _p, CLAUDE_CODE_ENTRYPOINT: _e, ...env } = process.env;
  return { ...env, CLAUDE_PLUGIN_ROOT: ROOT, PAIRINGBUDDY_SOLO: "" };
};

function pb(repo, ...args) {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: repo.dir, env: cleanEnv(), encoding: "utf8" });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr, json: () => pbJson(result.stdout) };
}

const status = (repo) => {
  const out = pb(repo, "status", "--action", "--json");
  assert.equal(out.code, 0, out.stderr);
  return out.json();
};

const parkedEntry = (repo) => parkedEntries(repo.dir)[0];

test("a run already past its cap (attempt 4 named) is offered no attempt under auto: it is set aside as a decision, with its last stop as evidence", () => {
  const repo = spentRun();

  const said = status(repo);
  assert.doesNotMatch(said.action, /Start the workflow/, said.action);
  assert.doesNotMatch(said.action, /stage fail/, said.action);
  assert.match(said.action, new RegExp(`each of its ${STALL_AFTER} tries`));
  assert.match(said.action, /unit park/);
  assert.equal(said.nothingCanGoOn, false);

  const parked = pb(repo, "unit", "park");
  assert.equal(parked.code, 0, parked.stderr);
  assert.equal(parked.json().kind, "decision");
  const entry = parkedEntry(repo);
  assert.equal(entry.held, true, "held for the human, not taken up again at once");
  assert.equal(entry.stopRecord?.code, "step-failed", "the ask shows the stop of the last try");
});

test("with a human, a stage whose tries are spent is offered no attempt either", () => {
  const repo = spentRun({ policy: { mode: "", source: "" } });

  const said = status(repo);

  assert.doesNotMatch(said.action, /Start the workflow/, said.action);
  assert.match(said.action, /unit park/);
});

test("a stop on the last try is never cleared for a rerun under auto; one with a try left is, and names which try comes next", () => {
  const last = makeRepo({ stage: active(STALL_AFTER), stages: [...STAGES, active(STALL_AFTER)], stop: STEP_FAILED, stopsCleared: { "code-tdd": STALL_AFTER - 1 } });
  const lastSaid = status(last);
  assert.doesNotMatch(lastSaid.action, /stage fail/, lastSaid.action);
  assert.match(lastSaid.action, /unit park/);

  const earlier = makeRepo({ stage: active(1), stages: [...STAGES, active(1)], stop: STEP_FAILED });
  assert.match(status(earlier).action, new RegExp(`stage fail.*runs again \\(1 of its ${STALL_AFTER} runs with no progress spent\\)`));
});

test("pb stage fail counts a failed run with no stop too, so a stage failed by hand over and over still meets the cap", () => {
  const repo = makeRepo();
  for (let attempt = 1; attempt <= STALL_AFTER; attempt += 1) {
    if (attempt > 1) {
      const ledger = readLedger(repo.ledgerPath);
      writeLedger(repo.ledgerPath, { ...ledger, stage: active(attempt), stages: [...ledger.stages, active(attempt)] });
    }
    assert.equal(pb(repo, "stage", "fail").code, 0);
  }

  assert.deepEqual(readLedger(repo.ledgerPath).stopsCleared, { "code-tdd": STALL_AFTER });
  assert.doesNotMatch(status(repo).action, /Start the workflow/);
});

// A cap stops loops, not work (shared-node/limits.mjs): a failed run whose red suite fails fewer tests than any before it
// starts the count over; runs stuck at the same count spend it as before.
test("pb stage fail counts only failed runs that made no progress: failures going 4 to 0 never spend the tries", () => {
  const failRuns = (counts) => {
    const repo = makeRepo();
    counts.forEach((failing, i) => {
      const ledger = readLedger(repo.ledgerPath);
      const full = { stage: "code-tdd", attempt: i + 1, runs: [{ runner: "node", exitCode: 1, failures: Array.from({ length: failing }, (_, n) => `t${n}`) }] };
      writeLedger(repo.ledgerPath, { ...ledger, stage: active(i + 1), stages: [...ledger.stages, active(i + 1)], tests: { full } });
      assert.equal(pb(repo, "stage", "fail").code, 0);
    });
    return readLedger(repo.ledgerPath).stopsCleared["code-tdd"];
  };
  assert.ok(failRuns([4, 3, 2, 1]) < STALL_AFTER);
  assert.equal(failRuns([2, 2, 2]), STALL_AFTER);
});

test("the gate refuses to start a stage past its tries", () =>
  withRepo({ ledger: { ...makeLedger({ stage: { name: CONFIG, status: "failed", runId: "wf_3", attempt: STALL_AFTER, startedAt: null }, stages: [{ name: CONFIG, status: "failed", runId: "wf_3", attempt: STALL_AFTER }] }), stopsCleared: { [CONFIG]: STALL_AFTER } } }, async (repo) => {
    const result = await runGate(stageCall(repo.dir, CONFIG, { pluginRoot: ROOT, attempt: STALL_AFTER + 1, task: { description: "set x" } }));

    assert.equal(result.code, 0, result.stderr);
    const out = JSON.parse(result.stdout).hookSpecificOutput;
    assert.equal(out.permissionDecision, "deny");
    assert.match(out.permissionDecisionReason, new RegExp(`^Stage tries: pairingbuddy:${CONFIG} cannot start attempt ${STALL_AFTER + 1}`));
  }));

// One fact, one source (shared-node/auto-route.mjs stageRuns): whether a stage may run again is read in one place, and an
// accepted answer pb has not handed to any step yet is a reason to run, whatever the tries say (Progress rule 5). Live
// (2026-12-28): past a stage's cap, pb accepted a recommended rework, said the stage runs again and does it first, and the
// same status said no try is left and offered only recommend or park, so the accepted rework never ran.
const REWORK = "Pass an empty payload in the two queue tests";
const recommend = (repo) => pb(repo, "question", "add", "--recommend", REWORK, "--text", "The type check fails only on the two payload lines.");

test("past its cap, a recommended rework pb accepts is work the stage runs: status names the start, and the gate lets it through", async () => {
  const repo = spentRun();

  const added = recommend(repo);

  assert.equal(added.code, 0, added.stderr);
  const said = status(repo);
  assert.match(said.action, /Start the workflow/, said.action);
  assert.doesNotMatch(said.action, /no try is left|unit park/, said.action);
  const gate = await runGate(stageCall(repo.dir, "code-tdd", { pluginRoot: ROOT, attempt: STALL_AFTER + 1, task: { description: "Task 9: Rounding" } }));
  assert.notEqual(JSON.parse(gate.stdout || "{}").hookSpecificOutput?.permissionDecision, "deny", gate.stdout);
});

test("a second recommended rework in the same task and stage is accepted as work too, and runs", () => {
  const repo = spentRun();
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "T1a", branch: "feat/x", base: "main", tasks: [], commits: [], questions: [{ gate: "session", task: "Task 9: Rounding", step: "the session", ambiguity: "an earlier rework", answer: "Do as recommended: an earlier rework", answeredBy: "pb", settled: "rework", takenAt: "code-tdd" }] }));

  assert.equal(recommend(repo).code, 0);

  assert.match(status(repo).action, /Start the workflow/);
});

test("once the stage was handed the accepted work, its spent tries hold again: a repeat of the same rework buys no run", () => {
  const repo = spentRun();
  recommend(repo);
  const ledger = readLedger(repo.ledgerPath);
  writeLedger(repo.ledgerPath, { ...ledger, tests: { ...ledger.tests, edgeGaps: ledger.tests.edgeGaps.map((gap) => ({ ...gap, handed: { stage: "code-tdd", attempt: STALL_AFTER + 1 } })) } });

  assert.equal(recommend(repo).code, 0);

  assert.match(status(repo).action, /unit park/);
});
