// Scenario: never-stop-audit. An independent read of the never-stop rule (2026-12-13) found ways a night could still end
// with work left: a stage workflow that died with its stage still active, pb's own failures parked for good, the test
// run's own files taken for the human's, AskUserQuestion let through where the Stop hook would block, plan stepping that
// gives up past [HUMAN] units, a Workflow call that fails and leaves 120 seconds of silence, a Stop hook that errors
// silently, a loop guard fooled by a timestamp. Each case here is one of them, against the real CLI and the real hooks.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { readLedger, updateLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { HOLD_ROUTES, RETRY, STALL_AFTER, routeOf } from "../../shared-node/auto-route.mjs";
import { STAGE_SILENT_MS } from "../../shared-node/auto-route.mjs";
import { stateFingerprint } from "../../shared-node/auto-loop.mjs";
import { sha256 } from "./tap-fixture.mjs";
import { pbJson } from "./pb-json.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const CLI = join(ROOT, "cli", "pb.mjs");
const CONFIG_TEXT = '{"runners":{}}\n';
const SESSION = "audit-session";

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@e", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@e" } }).trim();

const STAGES = [{ name: "code-scenarios", status: "done", attempt: 1 }];
const ACTIVE_TDD = { name: "code-tdd", status: "active", runId: "wf_tdd", attempt: 1, startedAt: null };

function makeRepo(over = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "never-stop-audit-")));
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
    policy: { mode: "auto", source: "permission_mode" }, tree: { at: {} },
    stage: ACTIVE_TDD, stages: [...STAGES, ACTIVE_TDD], gates: { "G:scenarios": { source: "auto" } }, tests: {}, commits: [], retries: {}, spend: { agents: 0, tokens: 0 },
    stop: null, needsHuman: null, ...over,
  });
  return { dir, taskDir, ledgerPath: join(taskDir, "ledger.json") };
}

const cleanEnv = (extra = {}) => {
  const { PAIRINGBUDDY_GATE_POLICY: _p, CLAUDE_CODE_ENTRYPOINT: _e, ...env } = process.env;
  return { ...env, CLAUDE_PLUGIN_ROOT: ROOT, PAIRINGBUDDY_SOLO: "", ...extra };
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

function hook(name, repo, payload, extraEnv = {}) {
  const result = spawnSync(process.execPath, [join(ROOT, "hooks", name)], { cwd: repo.dir, env: cleanEnv(extraEnv), input: JSON.stringify({ cwd: repo.dir, session_id: SESSION, permission_mode: "auto", ...payload }), encoding: "utf8" });
  return result.stdout.trim() === "" ? null : JSON.parse(result.stdout);
}

const stopHook = (repo, extraEnv) => hook("stop.mjs", repo, { hook_event_name: "Stop", stop_hook_active: true }, extraEnv);
const ASK = { questions: [{ question: "Go on?", header: "Go on", multiSelect: false, options: [{ label: "yes", description: "y" }, { label: "no", description: "n" }] }] };
const ask = (repo) => hook("gate-boot.mjs", repo, { hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", tool_input: ASK });

// A workflow transcript folder whose newest write is `ageMs` old.
function transcript(repo, ageMs) {
  const dir = join(repo.dir, "transcripts", "wf_tdd");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "agent-a1.jsonl");
  writeFileSync(file, "{}\n");
  const when = new Date(Date.now() - ageMs);
  utimesSync(file, when, when);
  utimesSync(dir, when, when);
  return dir;
}

// ---------- 2. a stage workflow that died with its stage still active ----------

test("a stage whose workflow went silent past the liveness limit is no longer running: under auto it is cleared and run again", () => {
  const repo = makeRepo();
  updateLedger(repo.ledgerPath, (ledger) => ({ ...ledger, stage: { ...ledger.stage, transcriptDir: transcript(repo, STAGE_SILENT_MS + 60_000) } }));

  const said = status(repo);

  assert.match(said.action, /stage fail/);
  assert.equal(said.nothingCanGoOn, false);
  assert.equal(stopHook(repo)?.decision, "block", "the Stop hook does not stay silent on a dead stage");
});

test("a stage whose workflow wrote recently is still running, and the session waits for it", () => {
  const repo = makeRepo();
  updateLedger(repo.ledgerPath, (ledger) => ({ ...ledger, stage: { ...ledger.stage, transcriptDir: transcript(repo, 60_000) } }));

  assert.doesNotMatch(status(repo).action, /stage fail clears it, rerun/);
  assert.equal(stopHook(repo), null, "a running stage owns the turn");
});

test("pb stage fail on a dead stage counts the clear, so its reruns are capped like a stop's", () => {
  const repo = makeRepo();
  updateLedger(repo.ledgerPath, (ledger) => ({ ...ledger, stage: { ...ledger.stage, transcriptDir: transcript(repo, STAGE_SILENT_MS + 60_000) } }));

  assert.equal(pb(repo, "stage", "fail").code, 0);

  assert.deepEqual(readLedger(repo.ledgerPath).stopsCleared, { "code-tdd": 1 });
});

test("a stage verb called with words pb does not take is kept as a crash, since the workflow is what is wrong", () => {
  const repo = makeRepo();

  const out = pb(repo, "stage", "stop", "not-a-stop-code");

  assert.notEqual(out.code, 0);
  assert.equal(existsSync(join(repo.taskDir, "crash.json")), true, out.stderr);
});

test("a dead stage is a hold with a route that reruns it", () => {
  assert.equal(HOLD_ROUTES["dead-stage"], RETRY);
});

// ---------- 3. pb's own failures are not parked for good ----------

test("a red full suite is run again before its unit is set aside: one flaky run must not end the night", () => {
  assert.equal(routeOf({ kind: "stop", code: "tests-red" }), RETRY);
});

// ---------- 4. files pb's own test runs wrote are pb's, not the human's ----------

test("files pb's own test run wrote are not the human's: they never hold the run, and pb unit park puts them away", () => {
  const repo = makeRepo({ stop: { reason: "blocked: waits", seq: 1, code: "blocked" } });
  writeFileSync(join(repo.dir, "coverage.xml"), "<coverage/>\n");
  updateLedger(repo.ledgerPath, (ledger) => ({ ...ledger, tree: { at: { "coverage.xml": "x" }, written: ["coverage.xml"] } }));

  const said = status(repo);
  assert.doesNotMatch(said.action, /coverage\.xml/);

  const parked = pb(repo, "unit", "park");
  assert.equal(parked.code, 0, parked.stderr);
  assert.equal(existsSync(join(repo.dir, "coverage.xml")), false, "the test run's file is put away with the run's leftovers");
});

test("the human's own uncommitted files never keep a unit from being set aside, and are left exactly as they were", () => {
  const repo = makeRepo({ stop: { reason: "blocked: waits", seq: 1, code: "blocked" } });
  writeFileSync(join(repo.dir, "notes.txt"), "the human's own\n");
  updateLedger(repo.ledgerPath, (ledger) => ({ ...ledger, tree: { at: { "notes.txt": "x" } } }));

  assert.doesNotMatch(status(repo).action, /notes\.txt/);
  const parked = pb(repo, "unit", "park");

  assert.equal(parked.code, 0, parked.stderr);
  assert.equal(readFileSync(join(repo.dir, "notes.txt"), "utf8"), "the human's own\n");
});

test("a run that kept no tree record (too many dirty paths) still parks, and moves none of them", () => {
  const repo = makeRepo({ stop: { reason: "blocked: waits", seq: 1, code: "blocked" } });
  writeFileSync(join(repo.dir, "notes.txt"), "the human's own\n");
  updateLedger(repo.ledgerPath, (ledger) => ({ ...ledger, tree: { at: null } }));

  const parked = pb(repo, "unit", "park");

  assert.equal(parked.code, 0, parked.stderr);
  assert.equal(readFileSync(join(repo.dir, "notes.txt"), "utf8"), "the human's own\n");
});

// ---------- 5. AskUserQuestion has the Stop hook's reach ----------

test("with a unit open and no run, AskUserQuestion is denied under auto, as the Stop hook would block", () => {
  const repo = makeRepo();
  rmSync(repo.taskDir, { recursive: true, force: true });

  const ended = stopHook(repo);
  const asked = ask(repo);

  assert.equal(ended?.decision, "block");
  assert.equal(asked?.hookSpecificOutput?.permissionDecision, "deny");
});

test("SessionStart says nobody answers when the session's permission mode is auto", () => {
  const repo = makeRepo();

  const out = hook("session-start.mjs", repo, { hook_event_name: "SessionStart", source: "startup" });

  assert.match(out.hookSpecificOutput.additionalContext, /<pairingbuddy-no-human>/);
});

// The human's dirty files hold nothing up: pb leaves them as they are and names its own next step.
test("with no unit open and a dirty tree, pb status --action under auto does not tell the session to ask the human", () => {
  const repo = makeRepo();
  rmSync(join(repo.dir, ".pairingbuddy", "run"), { recursive: true, force: true });
  writeFileSync(join(repo.dir, "notes.txt"), "dirty\n");

  const out = spawnSync(process.execPath, [CLI, "status", "--action", "--json"], { cwd: repo.dir, env: cleanEnv({ PAIRINGBUDDY_GATE_POLICY: "auto" }), encoding: "utf8" });
  const said = pbJson(out.stdout);

  assert.doesNotMatch(said.action, /ask them|ask the human|notes\.txt/);
  assert.notEqual(said.humanHolds, true);
});

// ---------- 9. the Stop hook is never silent on its own failure ----------

test("under auto, a Stop hook that fails itself blocks with the way back, never lets the turn end silently", () => {
  const repo = makeRepo({ stop: { reason: "step-failed: x", seq: 1, code: "step-failed" } });

  const said = stopHook(repo, { PAIRINGBUDDY_TEST_STOP_HOOK_THROW: "1" });

  assert.equal(said?.decision, "block");
  assert.match(said.reason, /status --action/);
});

test("a Stop hook that keeps failing blocks at most its cap of times in a row, never a night of blocks", () => {
  const repo = makeRepo({ stop: { reason: "step-failed: x", seq: 1, code: "step-failed" } });
  const failing = () => hook("stop.mjs", repo, { hook_event_name: "Stop", stop_hook_active: true, session_id: "failing-hook-session" }, { PAIRINGBUDDY_TEST_STOP_HOOK_THROW: "1" });

  const told = Array.from({ length: STALL_AFTER + 1 }, failing);

  assert.deepEqual(told.map((said) => said?.decision ?? null), [...Array(STALL_AFTER).fill("block"), null]);
});

test("hooks.json gives the Stop hook an explicit timeout", () => {
  const hooks = JSON.parse(readFileSync(join(ROOT, "hooks", "hooks.json"), "utf8")).hooks;
  const stop = hooks.Stop.flatMap(({ hooks: list }) => list).find(({ command }) => command.includes("stop.mjs"));
  assert.equal(typeof stop.timeout, "number");
});

// ---------- 10. the loop guard ----------

test("a crash's timestamp does not make the same state look new to the loop guard", () => {
  const repo = makeRepo();
  writeFileSync(join(repo.taskDir, "crash.json"), JSON.stringify({ verb: "stage fail", message: "boom", at: "2026-12-13T01:00:00.000Z" }));
  const first = stateFingerprint(repo.dir);
  writeFileSync(join(repo.taskDir, "crash.json"), JSON.stringify({ verb: "stage fail", message: "boom", at: "2026-12-13T02:00:00.000Z" }));

  assert.equal(stateFingerprint(repo.dir), first);
});

test("pb status --action under auto counts toward the loop guard too, so a cycle inside one turn is caught", () => {
  const repo = makeRepo({ stop: { reason: "step-failed: x", seq: 1, code: "step-failed" } });

  for (let i = 0; i < 6; i += 1) status(repo);

  assert.equal(status(repo).nothingCanGoOn, true, "the same state named over and over is a loop, and with nothing else the run waits");
});

// ---------- 6. plan stepping past [HUMAN] units, any number in a row ----------

const HUMAN_PLAN = [
  "# Plan", "", "## Tasks", "", "### Tracer 1: Data", "",
  "#### PR: Release one", "", "- [ ] **Task H1: [HUMAN] Sign off one**", "", "  Sign it.", "",
  "#### PR: Release two", "", "- [ ] **Task H2: [HUMAN] Sign off two**", "", "  Sign it.", "",
  "#### PR: Report", "", "- [ ] **Task C: Add the report**", "", "  Add it.", "",
].join("\n");

test("the plan steps past any number of units whose next task is a human's, to the next independent unit", async () => {
  const { parsePlan, planStep, stepPastHuman } = await import("../../shared-node/plan.mjs");
  const { units, problems } = parsePlan(HUMAN_PLAN);
  assert.deepEqual(problems, []);
  const context = { plan: "plan.md", openUnit: null, parked: [] };
  const { stop } = planStep(units, context);

  const past = stepPastHuman(units, context, stop);

  assert.equal(past?.unit, "Report");
});

test("after a publish that opened no pull request (kept local), the session that ran it is still sent to the plan's next unit", async () => {
  const repo = makeRepo();
  rmSync(join(repo.dir, ".pairingbuddy", "run"), { recursive: true, force: true });
  writeFileSync(join(repo.dir, "plan.md"), HUMAN_PLAN.replace("[HUMAN] Sign off one", "Ship one").replace("- [ ] **Task H1", "- [x] **Task H1").replace("#### PR: Release one", "#### PR: Release one\n\nLegacy: accepted"));
  const runs = join(repo.dir, ".pairingbuddy", "reports", "runs");
  for (const [id, kind, at] of [["r1", "code", "2026-12-13T01:00:00.000Z"], ["r2", "publish", "2026-12-13T02:00:00.000Z"]]) {
    mkdirSync(join(runs, id), { recursive: true });
    writeFileSync(join(runs, id, "kept.json"), JSON.stringify({ unit: "Release one", endedAt: at }));
    writeFileSync(join(runs, id, "ledger.json"), JSON.stringify({ kind, owner: { sessionId: SESSION }, plan: { path: "plan.md" } }));
  }
  const { nextUnitStep } = await import("../../shared-node/next-unit.mjs");

  assert.match(nextUnitStep(repo.dir, SESSION)?.action ?? "", /plan next plan\.md/);
});

test("after a publish, with the plan's next unit to open, AskUserQuestion is denied under auto exactly where the Stop hook blocks", () => {
  const repo = makeRepo();
  rmSync(join(repo.dir, ".pairingbuddy", "run"), { recursive: true, force: true });
  writeFileSync(join(repo.dir, "plan.md"), HUMAN_PLAN.replace("[HUMAN] Sign off one", "Ship one").replace("- [ ] **Task H1", "- [x] **Task H1").replace("#### PR: Release one", "#### PR: Release one\n\nLegacy: accepted").replace("[HUMAN] Sign off two", "Ship two"));
  const runs = join(repo.dir, ".pairingbuddy", "reports", "runs");
  for (const [id, kind, at] of [["r1", "code", "2026-12-13T01:00:00.000Z"], ["r2", "publish", "2026-12-13T02:00:00.000Z"]]) {
    mkdirSync(join(runs, id), { recursive: true });
    writeFileSync(join(runs, id, "kept.json"), JSON.stringify({ unit: "Release one", endedAt: at, prUrl: "https://example.invalid/pull/1" }));
    writeFileSync(join(runs, id, "ledger.json"), JSON.stringify({ kind, owner: { sessionId: SESSION }, plan: { path: "plan.md" } }));
  }

  const ended = stopHook(repo);
  const asked = ask(repo);

  assert.equal(ended?.decision, "block", "the Stop hook sends the session to the next unit");
  assert.equal(asked?.hookSpecificOutput?.permissionDecision, "deny", JSON.stringify(asked));
});

// ---------- 7. a Workflow call that fails before it runs ----------

const UNSTARTED = { name: "code-tdd", status: "active", runId: null, attempt: 1, startedAt: new Date().toISOString() };
const WORKFLOW_INPUT = { name: "pairingbuddy:code-tdd", args: { attempt: 1 } };

test("a Workflow call that errors before its run starts frees the stage's start at once, with no lease to wait out", () => {
  const repo = makeRepo({ stage: UNSTARTED, stages: [...STAGES, UNSTARTED] });

  hook("workflow-failed.mjs", repo, { hook_event_name: "PostToolUseFailure", tool_name: "Workflow", tool_input: WORKFLOW_INPUT, error: "Workflow failed to start" });

  assert.equal(readLedger(repo.ledgerPath).stage.startedAt, null);
  assert.match(status(repo).action, /Start the workflow pairingbuddy:code-tdd/);
});

test("a Workflow call auto mode denied frees the start too, and the session is told it may try again", () => {
  const repo = makeRepo({ stage: UNSTARTED, stages: [...STAGES, UNSTARTED] });

  const said = hook("workflow-failed.mjs", repo, { hook_event_name: "PermissionDenied", tool_name: "Workflow", tool_input: WORKFLOW_INPUT, reason: "[Destructive or Unwanted Actions]" });

  assert.equal(readLedger(repo.ledgerPath).stage.startedAt, null);
  assert.equal(said?.hookSpecificOutput?.retry, true);
});

test("a pb call the classifier keeps denying is retried at most its cap of times, then left denied", () => {
  const repo = makeRepo({ stage: UNSTARTED, stages: [...STAGES, UNSTARTED] });
  const denied = () => hook("workflow-failed.mjs", repo, { hook_event_name: "PermissionDenied", tool_name: "Workflow", tool_input: WORKFLOW_INPUT, reason: "[Destructive or Unwanted Actions]", session_id: "denied-session" });

  const said = Array.from({ length: STALL_AFTER + 1 }, denied);

  assert.deepEqual(said.map((out) => out?.hookSpecificOutput?.retry ?? null), [...Array(STALL_AFTER).fill(true), null]);
});

test("hooks.json runs the Workflow failure hook on a failed and on a denied call", () => {
  const hooks = JSON.parse(readFileSync(join(ROOT, "hooks", "hooks.json"), "utf8")).hooks;
  for (const event of ["PostToolUseFailure", "PermissionDenied"]) {
    assert.ok((hooks[event] ?? []).some(({ hooks: list }) => list.some(({ command }) => command.includes("workflow-failed.mjs"))), event);
  }
});

test("the coding skill no longer tells the session to ask the human after a failed Workflow start", () => {
  const skill = readFileSync(join(ROOT, "skills", "coding", "SKILL.md"), "utf8");
  assert.doesNotMatch(skill, /ask the human whether to start the stage again/);
});

// ---------- 8. permission prompts ----------

test("with a human, a stage start's prompt stays theirs: the gate asks it", () => {
  const done = { name: "code-scenarios", status: "done", runId: "wf_s", attempt: 1, startedAt: null };
  const repo = makeRepo({ stage: done, stages: [{ name: "intake", status: "done", attempt: 1 }, done], gates: { "G:type": { source: "auto" }, "G:scenarios": { source: "auto" } } });
  assert.match(status(repo).action, /pairingbuddy:code-tdd by name/);

  const said = hook("gate-boot.mjs", repo, { hook_event_name: "PreToolUse", permission_mode: "default", tool_name: "Workflow", tool_input: { name: "pairingbuddy:code-tdd" } });

  assert.equal(said?.hookSpecificOutput?.permissionDecision, "ask", JSON.stringify(said));
});

test("under auto, a stage start pb names is allowed by the gate outright, so auto mode's classifier has nothing to deny or fall back on", () => {
  const done = { name: "code-scenarios", status: "done", runId: "wf_s", attempt: 1, startedAt: null };
  const repo = makeRepo({ stage: done, stages: [{ name: "intake", status: "done", attempt: 1 }, done], gates: { "G:type": { source: "auto" }, "G:scenarios": { source: "auto" } } });
  assert.match(status(repo).action, /pairingbuddy:code-tdd by name/);

  const said = hook("gate-boot.mjs", repo, { hook_event_name: "PreToolUse", tool_name: "Workflow", tool_input: { name: "pairingbuddy:code-tdd" } });

  assert.equal(said?.hookSpecificOutput?.permissionDecision, "allow", JSON.stringify(said));
});

// ---------- 3. pb's own failures get an automatic later try before they count as the human's ----------

test("a unit pb set aside for its own failure is tried again on its own, but only once no other work is left", async () => {
  const { parkingStep } = await import("../../shared-node/parking.mjs");
  const entries = [{ id: "p1", unit: "Export", kind: "decision", waiting: false, retryLater: true, approved: false, needsWork: false, parent: null }];

  assert.deepEqual(parkingStep({ active: null, entries, planNext: { unit: "Report", chain: [] } }), { do: "plan-next" });
  assert.deepEqual(parkingStep({ active: null, entries, planNext: null }), { do: "switch", id: "p1" });
});

test("pb's own failure is tried again once for that failure, then it is the human's decision", async () => {
  const { entryFacts } = await import("../../shared-node/parked.mjs");
  const repo = makeRepo();
  const entry = (offered) => ({ id: "x", unit: "Export", kind: "decision", held: true, selfFault: true, failureKey: "crash", offered });

  const fresh = entryFacts(repo.dir, entry([]), null);
  const spent = entryFacts(repo.dir, entry(["failure:crash"]), null);

  assert.equal(fresh.waiting, false);
  assert.equal(fresh.retryLater, true);
  assert.equal(spent.waiting, true);
  assert.equal(spent.retryLater, false);
});

test("a unit set aside on a review decision with its code green does not hold up the units that depend on it", async () => {
  const { parkingStep } = await import("../../shared-node/parking.mjs");
  const entries = [{ id: "p1", unit: "Export", kind: "decision", waiting: true, green: true, approved: false, needsWork: false, parent: null }];

  assert.deepEqual(parkingStep({ active: null, entries, planNext: { unit: "Import", chain: ["Export"] } }), { do: "plan-next" });
});

test("pb unit park marks a unit set aside for pb's own failure, and taking it up again gives it fresh reruns and a note on what went wrong", () => {
  const repo = makeRepo({ stop: { reason: "step-failed: a step failed past its retries", seq: 1, code: "step-failed" }, stopsCleared: { "code-tdd": 3 } });

  const parked = pb(repo, "unit", "park");
  assert.equal(parked.code, 0, parked.stderr);
  const id = parked.json().parked;
  const entry = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "parked", id, "parked.json"), "utf8"));
  assert.equal(entry.selfFault, true);

  const said = status(repo);
  assert.match(said.action, new RegExp(`unit switch ${id}`));
  const switched = pb(repo, "unit", "switch", id);
  assert.equal(switched.code, 0, switched.stderr);

  const ledger = readLedger(repo.ledgerPath);
  assert.equal(ledger.stop, null);
  assert.deepEqual(ledger.stopsCleared, {});
  assert.match(ledger.task, /earlier attempt/i);
});

// Live, 2026-12-17: unit 008's Mend stopped the same way on each try, and each time pb parked it, status at once offered
// pb unit switch 008 again. The cause it was taken up for is recorded on it: parked again for that cause, it waits.
test("a unit taken up again for its own failure and parked again for the same kind of failure is not offered again", () => {
  const repo = makeRepo({ stop: { reason: "step-failed: a step failed past its retries", seq: 1, code: "step-failed" }, stopsCleared: { "code-tdd": 3 } });
  const first = pb(repo, "unit", "park").json().parked;
  assert.equal(pb(repo, "unit", "switch", first).code, 0);

  writeLedger(repo.ledgerPath, { ...readLedger(repo.ledgerPath), stop: { reason: "step-failed: the same step failed in other words", seq: 9, code: "step-failed" }, stopsCleared: { "code-tdd": 3 } });
  const again = pb(repo, "unit", "park");
  assert.equal(again.code, 0, again.stderr);
  const entry = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "parked", again.json().parked, "parked.json"), "utf8"));
  assert.equal(entry.offered.filter((cause) => cause.startsWith("failure:")).length, 1, JSON.stringify(entry));
  assert.match(entry.offered[0], /^failure:.*step-failed/);
  assert.match(entry.offered[1], /^retry-later@/, "the step it was taken up on, with the inputs it ran on");

  assert.doesNotMatch(status(repo).action, /unit switch/, "no offer again for the same cause");
});

// ---------- 1. a turn that ends outside the Stop hook (usage limit, API error) ----------

test("a turn that ends on an API error is recorded for the supervisor, with when a usage limit resets", () => {
  const repo = makeRepo();

  hook("stop-failure.mjs", repo, { hook_event_name: "StopFailure", error: "rate_limit", error_details: "429 Too Many Requests", last_assistant_message: "API Error: Claude usage limit reached. Your limit will reset at 3am." });

  const kept = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "stop-failure.json"), "utf8"));
  assert.equal(kept.error, "rate_limit");
  assert.equal(kept.session, SESSION);
  assert.equal(new Date(kept.resetAt).getHours(), 3);
});

test("hooks.json registers the StopFailure hook", () => {
  const hooks = JSON.parse(readFileSync(join(ROOT, "hooks", "hooks.json"), "utf8")).hooks;
  assert.ok((hooks.StopFailure ?? []).some(({ hooks: list }) => list.some(({ command }) => command.includes("stop-failure.mjs"))));
});

// A stand-in for claude: it logs how it was called, and plays a night: the first run hits the usage limit, the second takes
// the run to where nothing can go on.
function fakeClaude(repo) {
  const bin = join(repo.dir, "..", `fake-claude-${process.pid}-${Math.random().toString(36).slice(2)}.mjs`);
  tempDirs.push(bin);
  writeFileSync(bin, `#!/usr/bin/env node
import { appendFileSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { updateLedger } from ${JSON.stringify(join(ROOT, "shared-node", "ledger.mjs"))};
const log = join(process.cwd(), ".pairingbuddy", "claude-calls.log");
const calls = existsSync(log) ? readFileSync(log, "utf8").split("\\n").filter(Boolean).length : 0;
appendFileSync(log, JSON.stringify(process.argv.slice(2)) + "\\n");
if (calls === 0) {
  writeFileSync(join(process.cwd(), ".pairingbuddy", "run", "stop-failure.json"), JSON.stringify({ error: "rate_limit", session: "${SESSION}", at: new Date().toISOString(), resetAt: new Date(Date.now() + 1000).toISOString() }));
  process.exit(1);
}
updateLedger(join(process.cwd(), ".pairingbuddy", "run", "task", "ledger.json"), (ledger) => ({ ...ledger, stop: { reason: "human-stopped: the human stopped it", seq: ledger.seq + 1, code: "human-stopped" } }));
`);
  return bin;
}

test("pb human watch resumes the session after a usage limit resets, and ends when pb says nothing can go on", () => {
  const repo = makeRepo({ stop: { reason: "step-failed: x", seq: 1, code: "step-failed" } });
  const bin = fakeClaude(repo);

  const out = spawnSync(process.execPath, [CLI, "human", "watch", "--session", SESSION], { cwd: repo.dir, env: cleanEnv({ PB_CLAUDE_BIN: `${process.execPath} ${bin}`, PB_WATCH_SLEEP_SCALE: "0" }), encoding: "utf8" });

  assert.equal(out.status, 0, out.stderr + out.stdout);
  const calls = readFileSync(join(repo.dir, ".pairingbuddy", "claude-calls.log"), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  assert.equal(calls.length, 2, "one run, the usage limit, then one resume");
  for (const call of calls) {
    assert.ok(call.includes("--resume") && call.includes(SESSION), JSON.stringify(call));
    assert.ok(call.includes("go on"), JSON.stringify(call));
  }
  assert.match(out.stdout, /nothing can go on|pb-questions/i);
});

test("pb human watch does not start a session when nothing can go on already", () => {
  const repo = makeRepo({ stop: { reason: "human-stopped: the human stopped it", seq: 1, code: "human-stopped" } });
  const bin = fakeClaude(repo);

  const out = spawnSync(process.execPath, [CLI, "human", "watch", "--session", SESSION], { cwd: repo.dir, env: cleanEnv({ PB_CLAUDE_BIN: `${process.execPath} ${bin}`, PB_WATCH_SLEEP_SCALE: "0" }), encoding: "utf8" });

  assert.equal(out.status, 0, out.stderr);
  assert.equal(existsSync(join(repo.dir, ".pairingbuddy", "claude-calls.log")), false);
});

test("pb human watch decides from what ended the run: wait for a reset, back off on an outage, stop on what only the human fixes", async () => {
  const { watchDecision } = await import("../../shared-node/watch.mjs");
  const now = Date.parse("2026-12-13T01:00:00.000Z");

  assert.deepEqual(watchDecision({ failure: { error: "rate_limit", resetAt: "2026-12-13T03:00:00.000Z" }, now, outages: 0 }), { do: "sleep", ms: 2 * 3600_000 + 60_000, why: "the usage limit resets" });
  assert.equal(watchDecision({ failure: { error: "rate_limit" }, now, outages: 0 }).do, "sleep");
  assert.equal(watchDecision({ failure: { error: "server_error" }, now, outages: 2 }).ms, 8 * 60_000);
  assert.equal(watchDecision({ failure: { error: "billing_error" }, now, outages: 0 }).do, "stop");
  assert.equal(watchDecision({ failure: null, now, outages: 0, stalledRuns: 0 }).do, "resume");
  assert.equal(watchDecision({ failure: null, now, outages: 0, stalledRuns: 5 }).do, "stop");
});

test("a bug in pb while reading a run is not an unreadable run: under auto the session is sent to read it again, not to wait", () => {
  const repo = makeRepo({ stop: { reason: "step-failed: x", seq: 1, code: "step-failed" } });

  const out = spawnSync(process.execPath, [CLI, "status", "--action", "--json"], { cwd: repo.dir, env: cleanEnv({ PAIRINGBUDDY_TEST_READRUN_THROW: "1" }), encoding: "utf8" });
  const said = pbJson(out.stdout);

  assert.equal(said.nothingCanGoOn, false, out.stdout + out.stderr);
  assert.match(said.action, /status --action/);
});

test("a ledger that truly does not read still holds the run for the human", () => {
  const repo = makeRepo();
  writeFileSync(repo.ledgerPath, "{ not json");

  const ended = stopHook(repo);

  assert.equal(ended, null, "nothing can go on: only the human mends the ledger");
});
