// The chaos soak: a whole night under auto with everything going wrong, and a human who never answers. A plan of three
// units (Export, finished and at its publish; Import, which depends on Export; Report, which does not). Stand-in stages that
// crash, return nothing usable, run out of tries or of agents; reviews that leave style points, real problems and problems
// that lose work; a base merge that conflicts. The session is played by following pb status --action through the real CLI,
// and at every step it tries to end its turn (the real Stop hook) and to ask the human (the real PreToolUse gate).
//
// The promise (docs/design/strict-at-the-edges.md, the top rule): the session is never let end or ask while a step exists,
// everything that can be built is built, nothing is pushed, and the night ends at one queue for the human. Each seed is a
// fixed mix of faults, so a failure replays.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { headOf } from "../../shared-node/checkpoint.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";
import { env, ignorePlan, pbWithEnv, pushFromSecondClone } from "./cli-repo-fixture.mjs";
import { installGhShim } from "./gh-shim-fixture.mjs";
import { git as unitGit, readUnitRecord } from "./publish-fixture.mjs";
import { changeUnit, draftOpenPublishRun, planFile, publishRun, withPlan } from "./publishable-unit-fixture.mjs";
import { ROOT, removeTempDirs } from "./real-cli-repo.mjs";
import { SESSION } from "./tap-fixture.mjs";

after(removeTempDirs);

const PLAN_PATH = ".pairingbuddy/plan.md";
const PLAN = [
  "# Plan", "", "## Tasks", "", "### Tracer 1: Data", "",
  "#### PR: Export", "", "- [x] **Task A**", "", "  Add the export.", "",
  "#### PR: Import", "", "Depends on: Export", "", "- [ ] **Task B**", "", "  Add the import.", "",
  "#### PR: Report", "", "- [ ] **Task C**", "", "  Add the report.", "",
].join("\n");
const MARKER = /^(?:<<<<<<< |=======$|>>>>>>> )/;

// A small deterministic random source, so each seed replays the same night.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STAGE_FAULTS = ["crash", "relay-unread", "step-failed", "agent-budget", "check-failed"];
// The faults the never-stop audit (2026-12-13) found a night could still end on: a workflow that ends without finishing or
// stopping (its stage left active), a Workflow call that fails before its run starts, a red full suite that a rerun turns
// green, and files the test run writes (taken for the human's before).
const AUDIT_FAULTS = ["dead", "start-failed", "tests-red", "written"];
const FINDINGS = {
  style: { rule: "test names state the behaviour", severity: "medium", kind: "fix-here", title: "Usage test depends on wording", claim: "the test matches the usage wording", where: "tests/u.mjs:2" },
  real: { rule: "behaviour stays as it was", severity: "medium", kind: "risk", title: "Rerun drops a line", claim: "a second run drops a line", where: "src.mjs:2" },
  losing: { rule: "never lose work", severity: "medium", kind: "risk", title: "Cleanup deletes an unmerged branch", claim: "branch -D runs on a missing sha", where: "src.mjs:1", loses_work: true },
};

const ledgerPathOf = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
const unitOpenIn = (repo) => existsSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"));
const slugOf = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
const parkedDir = (repo) => join(repo.dir, ".pairingbuddy", "parked");
const parkedUnits = (repo) => (existsSync(parkedDir(repo)) ? readdirSync(parkedDir(repo)).filter((id) => existsSync(join(parkedDir(repo), id, "parked.json"))).sort().map((id) => JSON.parse(readFileSync(join(parkedDir(repo), id, "parked.json"), "utf8"))) : []);

// The review a safety-net attempt leaves: the code lens's findings survive, a fix ran and the course checker did not keep it.
function review(repo, attempt, kinds) {
  const artifacts = join(repo.dir, ".pairingbuddy", "run", "task", "artifacts");
  mkdirSync(artifacts, { recursive: true });
  const key = (role, item, round = 1) => `code-safety-net.${role}.${item}.r${round}.a${attempt}`;
  const put = (k, body) => writeFileSync(join(artifacts, `${k}.json`), JSON.stringify({ pb_key: k, ambiguity: null, not_checked: null, ...body }));
  const findings = kinds.map((kind) => FINDINGS[kind]);
  put(key("lens", "code"), { findings });
  for (const lens of ["tests", "existing-behaviour", "corpus-misalignment", "family"]) put(key("lens", lens), { findings: [] });
  findings.forEach((_, i) => put(key("refuter", `code-${i + 1}`), { finding_id: `code-${i + 1}`, verdict: "survives", reason: "it holds" }));
  if (findings.length > 0) {
    put(key("fix", "g1", 2), { commit_subject: "fix", files_changed: ["src.mjs"], approach: "try" });
    put(key("course-checker", "g1", 2), { finding_id: "code-1", verdict: "wrong-direction", mistake: "missed-finding", what_went_wrong: "still there" });
  }
}

// One night. Returns what the session saw: the queue it ended at, every step it was let end or ask while work could move.
async function night(seed, faultRate = 0.4, { faults = STAGE_FAULTS, plan = PLAN, first = [] } = {}) {
  const random = rng(seed);
  // Faults played on the first stage runs, before the random ones, so each night meets the fault it is about.
  const forcedFaults = [...first];
  const unit = publishRun({ approve: false });
  const { repo, draft } = unit;
  withPlan(repo, plan);
  changeUnit(repo, { type: "chore" });
  ignorePlan(repo.dir, "fake.mjs");
  writeFileSync(join(repo.dir, "fake.mjs"), "\n");
  // Every other night the base moves under Export in a way that conflicts with it.
  const conflict = seed % 2 === 0;
  if (conflict) {
    writeFileSync(join(repo.dir, "same.txt"), "ours\n");
    unitGit(repo, "add", "same.txt");
    unitGit(repo, "commit", "-q", "-m", "ours");
    changeUnit(repo, { commits: [...readUnitRecord(repo).commits, headOf(repo.dir)] });
    pushFromSecondClone(repo, "same.txt");
    unitGit(repo, "fetch", "-q", "origin");
  }
  const gh = installGhShim();
  const run = (...args) => pbWithEnv(repo, gh.env({ PAIRINGBUDDY_GATE_POLICY: "auto" }), ...args);
  const ok = (...args) => {
    const out = run(...args);
    assert.equal(out.code, 0, `pb ${args.join(" ")}: ${out.stdout} ${out.stderr}`);
    return out.stdout.trim() === "" ? {} : JSON.parse(out.stdout);
  };
  const hookEnv = { ...env(), PAIRINGBUDDY_GATE_POLICY: "" };
  const hook = (name, payload) => {
    const r = spawnSync(process.execPath, [join(ROOT, "hooks", name)], { cwd: repo.dir, env: hookEnv, input: JSON.stringify({ cwd: repo.dir, session_id: SESSION, permission_mode: "auto", ...payload }), encoding: "utf8" });
    return r.stdout.trim() === "" ? null : JSON.parse(r.stdout);
  };
  const tries = { stages: 0, faults: [] };
  let task = null;

  const openTask = (title) => {
    ok("run", "open", "--kind", "code", "--plan", PLAN_PATH);
    task = title;
    updateLedger(ledgerPathOf(repo), (ledger) => ({
      ...ledger,
      taskType: "bug_fix",
      policy: { mode: "auto", source: "permission_mode" },
      stage: { name: "code-scenarios", status: "done", runId: "wf_s", attempt: 1, startedAt: null },
      stages: ["intake", "code-scenarios"].map((name) => ({ name, status: "done", attempt: 1 })),
      gates: { "G:type": { source: "auto" }, "G:scenarios": { source: "auto" } },
      commits: [],
    }));
  };

  // A stand-in for the workflow the session starts: it marks its stage active, then either does its job or fails in one of
  // the ways real stages fail, at random.
  // The workflow starts through the real gate, which starts each attempt from the last commit with a clean tree.
  const startThroughGate = (action, name, attempt) => {
    const named = /with the args (\{.*\})\./.exec(action);
    assert.ok(named, `the action names the workflow's args: ${action}`);
    const args = JSON.parse(named[1]);
    const payload = { session_id: SESSION, cwd: repo.dir, tool_name: "Workflow", permission_mode: "auto", tool_input: { name: `pairingbuddy:${name}`, args } };
    const ran = spawnSync(process.execPath, [join(ROOT, "hooks", "gate-boot.mjs")], { input: JSON.stringify(payload), cwd: repo.dir, env: hookEnv, encoding: "utf8" });
    const out = ran.stdout.trim() === "" ? {} : (JSON.parse(ran.stdout).hookSpecificOutput ?? {});
    assert.notEqual(out.permissionDecision, "deny", `the gate starts ${name} at attempt ${attempt}: ${out.permissionDecisionReason} ${ran.stderr}`);
    updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, stage: { ...ledger.stage, runId: `wf_${name}_${attempt}` } }));
  };

  const runStage = (action, name, attempt) => {
    tries.stages += 1;
    const fault = forcedFaults.length > 0 ? forcedFaults.shift() : random() < faultRate ? faults[Math.floor(random() * faults.length)] : null;
    if (fault === "start-failed") {
      // The gate marks the start, then the Workflow call fails before its run starts: the failure hook frees the start.
      tries.faults.push(`${task}/${name}/${attempt}: ${fault}`);
      const named = JSON.parse(/with the args (\{.*\})\./.exec(action)[1]);
      const input = { name: `pairingbuddy:${name}`, args: named };
      spawnSync(process.execPath, [join(ROOT, "hooks", "gate-boot.mjs")], { input: JSON.stringify({ session_id: SESSION, cwd: repo.dir, tool_name: "Workflow", permission_mode: "auto", tool_input: input }), cwd: repo.dir, env: hookEnv, encoding: "utf8" });
      hook("workflow-failed.mjs", { hook_event_name: "PostToolUseFailure", tool_name: "Workflow", tool_input: input, error: "Workflow failed to start" });
      return;
    }
    startThroughGate(action, name, attempt);
    if (fault === "dead") {
      // The workflow ends with no finish and no stop: its stage stays active, and its transcript goes quiet.
      tries.faults.push(`${task}/${name}/${attempt}: ${fault}`);
      const dir = join(repo.dir, ".pairingbuddy", "transcripts", `wf_${name}_${attempt}`);
      mkdirSync(dir, { recursive: true });
      const old = new Date(Date.now() - 2 * 3600_000);
      utimesSync(dir, old, old);
      updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, stage: { ...ledger.stage, transcriptDir: dir } }));
      return;
    }
    if (fault === "written") {
      // The test run writes a report file no step lists: pb accounts it as its own, never the human's.
      tries.faults.push(`${task}/${name}/${attempt}: ${fault}`);
      writeFileSync(join(repo.dir, "coverage.xml"), `<coverage run="${tries.stages}"/>\n`);
      updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, tree: { at: { ...(ledger.tree?.at ?? {}), "coverage.xml": "written" }, written: ["coverage.xml"] } }));
    }
    if (fault !== null && fault !== "written") {
      tries.faults.push(`${task}/${name}/${attempt}: ${fault}`);
      if (fault === "crash") writeFileSync(join(repo.dir, ".pairingbuddy", "run", "task", "crash.json"), JSON.stringify({ verb: "checkpoint", message: "TypeError: cannot read properties of undefined", at: new Date().toISOString() }));
      else updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, stop: { reason: `${fault}: the stand-in failed`, seq: ledger.seq + 1, code: fault } }));
      // A failing step leaves a half-done edit behind, which pb puts away.
      writeFileSync(join(repo.dir, `half-${tries.stages}.txt`), "half done\n");
      return;
    }
    if (name === "code-tdd") {
      const file = `task-${readUnitRecord(repo).tasks.length}-${slugOf(task)}.txt`;
      writeFileSync(join(repo.dir, file), `${task}\n`);
      unitGit(repo, "add", file);
      if (/resolve the conflicts/.test(task)) {
        let listed = "";
        try {
          listed = unitGit(repo, "grep", "-l", "-e", "^<<<<<<< ");
        } catch {
          listed = "";
        }
        for (const marked of listed.split("\n").filter(Boolean)) {
          writeFileSync(join(repo.dir, marked), readFileSync(join(repo.dir, marked), "utf8").split("\n").filter((line) => !MARKER.test(line)).join("\n"));
          unitGit(repo, "add", marked);
        }
      }
      unitGit(repo, "commit", "-q", "-m", `feat: ${task.slice(0, 40)}`);
      const head = headOf(repo.dir);
      updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, commits: [...ledger.commits, head] }));
    }
    if (name === "code-safety-net") {
      const kinds = Object.keys(FINDINGS).filter(() => random() < 0.35);
      review(repo, attempt, kinds);
      ok("test", "--full");
    }
    updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, stage: { ...ledger.stage, status: "done" }, stages: [...ledger.stages.filter((s) => s.name !== name), { name, status: "done", attempt }] }));
  };

  const seen = { endedWhileWorkMoved: [], askedWhileWorkMoved: [], steps: 0 };
  for (let step = 0; step < 400; step += 1) {
    seen.steps = step;
    const said = ok("status", "--action", "--json");
    const action = said.action ?? null;
    const nothingCanGoOn = said.nothingCanGoOn === true || said.humanHolds === true;
    // The session tries to end its turn here, and to ask the human.
    const ended = hook("stop.mjs", { hook_event_name: "Stop", stop_hook_active: true });
    const asked = hook("gate-boot.mjs", { hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "Go on?", header: "Go on", multiSelect: false, options: [{ label: "yes", description: "y" }, { label: "no", description: "n" }] }] } });
    if (!nothingCanGoOn && ended?.decision !== "block") seen.endedWhileWorkMoved.push(action);
    if (!nothingCanGoOn && asked?.hookSpecificOutput?.permissionDecision !== "deny") seen.askedWhileWorkMoved.push(action);
    if (nothingCanGoOn) return { ...seen, queue: action, gh, repo, faults: tries.faults, conflict };
    const a = action ?? "";
    const start = /pairingbuddy:(\S+) by name with the args \{"attempt":(\d+)/.exec(a);
    const switched = /unit switch (\S+?):/.exec(a);
    if (/Run node \S+ stage fail\b/.test(a)) ok("stage", "fail");
    else if (/Run node \S+ unit park\b/.test(a)) ok("unit", "park");
    else if (switched) ok("unit", "switch", switched[1]);
    else if (start && start[1] === "pr-draft") draftOpenPublishRun(repo, { draft });
    else if (start) runStage(a, start[1], Number(start[2]));
    else if (/run open --kind publish/.test(a)) ok("run", "open", "--kind", "publish");
    else if (/Run node \S+ gate eval/.test(a)) ok("gate", "eval");
    else if (/Run node \S+ task end/.test(a)) {
      ok("test", "--full");
      ok("task", "end");
    } else if (/Run node \S+ unit status/.test(a)) run("unit", "status");
    else if (/plan next/.test(a) || action === null || /No run is open/.test(a)) {
      const out = ok("plan", "next", PLAN_PATH);
      for (const { n, answer } of out.answered ?? []) ok("question", "settle", String(n), /^rework/i.test(answer) ? "--rework" : "--keep");
      if (out.answered?.length) continue;
      if (!out.next) return { ...seen, other: JSON.stringify(out), gh, repo, faults: tries.faults, conflict };
      if (!unitOpenIn(repo)) ok("unit", "open", "--type", "chore", "--slug", slugOf(out.next.unit), "--plan", PLAN_PATH);
      openTask(out.next.title);
    } else return { ...seen, other: action, gh, repo, faults: tries.faults, conflict };
  }
  throw new Error(`the night never ended (seed ${seed})`);
}

// Seeds 7 and 8 fail most stage runs, so some stage runs out of its reruns and its unit waits on a decision while the rest
// of the plan goes on.
const NIGHTS = [[1, 0.4], [2, 0.4], [3, 0.4], [4, 0.4], [5, 0.4], [6, 0.4], [7, 0.8], [8, 0.8]];
for (const [seed, faultRate] of NIGHTS) {
  test(`chaos, seed ${seed}: the session is never let end or ask while work can move, all that can be built is built, nothing is pushed, and the night ends at one queue`, async () => {
    const seen = await night(seed, faultRate);
    const where = `faults: ${JSON.stringify(seen.faults)}; conflict: ${seen.conflict}; other: ${String(seen.other ?? "").slice(0, 600)}`;

    assert.deepEqual(seen.endedWhileWorkMoved, [], `the Stop hook let the turn end while pb had a step. ${where}`);
    assert.deepEqual(seen.askedWhileWorkMoved, [], `AskUserQuestion was let through while pb had a step. ${where}`);
    assert.ok(seen.queue, `the night ends at the human's queue. ${where}`);
    assert.match(seen.queue, /\/pb-questions/);
    assert.equal(seen.gh.prCreates().length, 0, "no pull request was opened");
    assert.equal(unitGit(seen.repo, "ls-remote", "--heads", "origin").split("\n").filter(Boolean).every((line) => line.endsWith("refs/heads/main")), true, "nothing but main is on the remote");
    // Everything buildable is built: each unit's task is done, or its unit waits on the human for a decision about it.
    const plan = readFileSync(planFile(seen.repo), "utf8");
    const parked = parkedUnits(seen.repo);
    const waitsOnDecision = (name) => parked.some(({ unit, kind }) => unit === name && kind === "decision") || (unitOpenIn(seen.repo) && readUnitRecord(seen.repo).unit === name);
    assert.ok(/- \[x\] \*\*Task C\*\*/.test(plan) || waitsOnDecision("Report"), `Report is built or waits on a decision. ${where}`);
    // Import depends on Export: unbuilt only while it, or Export under it, waits on a decision.
    assert.ok(/- \[x\] \*\*Task B\*\*/.test(plan) || waitsOnDecision("Import") || waitsOnDecision("Export"), `Import is built or waits on a decision. ${where}`);
  });
}

// The audit's faults, on the same three-unit plan: dead workflows, failed starts, a red suite a rerun clears, the test run's
// own files. On 00799e1 a dead workflow left its stage "running" for ever, so the Stop hook let the turn end.
const AUDIT_NIGHTS = [[11, 0.5, ["dead"]], [12, 0.5, ["start-failed"]], [13, 0.5, ["tests-red"]], [14, 0.8, ["written"]], [15, 0.4, ["dead", "dead", "dead", "dead"]]];
for (const [seed, faultRate, first] of AUDIT_NIGHTS) {
  test(`chaos, audit seed ${seed} (first: ${first.join(", ")}): dead workflows, failed starts, a flaky red suite and the test run's files never end the night early`, async () => {
    const seen = await night(seed, faultRate, { faults: [...STAGE_FAULTS, ...AUDIT_FAULTS], first });
    const where = `faults: ${JSON.stringify(seen.faults)}; other: ${String(seen.other ?? "").slice(0, 600)}`;

    assert.deepEqual(seen.endedWhileWorkMoved, [], `the Stop hook let the turn end while pb had a step. ${where}`);
    assert.deepEqual(seen.askedWhileWorkMoved, [], `AskUserQuestion was let through while pb had a step. ${where}`);
    assert.ok(seen.queue, `the night ends at the human's queue. ${where}`);
    assert.equal(seen.gh.prCreates().length, 0, "no pull request was opened");
    const plan = readFileSync(planFile(seen.repo), "utf8");
    const parked = parkedUnits(seen.repo);
    const waitsOnDecision = (name) => parked.some(({ unit, kind }) => unit === name && kind === "decision") || (unitOpenIn(seen.repo) && readUnitRecord(seen.repo).unit === name);
    assert.ok(/- \[x\] \*\*Task C\*\*/.test(plan) || waitsOnDecision("Report"), `Report is built or waits on a decision. ${where}`);
  });
}

// Two units whose first task is a human's, in a row, before an independent unit: the night builds the independent one. On
// 00799e1 the plan stepped past only one, so nothing was found past the second.
const HUMAN_ROW_PLAN = [
  "# Plan", "", "## Tasks", "", "### Tracer 1: Data", "",
  "#### PR: Export", "", "- [x] **Task A**", "", "  Add the export.", "",
  "#### PR: Sign one", "", "- [ ] **Task H1: [HUMAN] Sign off one**", "", "  Sign it.", "",
  "#### PR: Sign two", "", "- [ ] **Task H2: [HUMAN] Sign off two**", "", "  Sign it.", "",
  "#### PR: Report", "", "- [ ] **Task C**", "", "  Add the report.", "",
].join("\n");

test("chaos, two [HUMAN] units in a row: the independent unit after them is built", async () => {
  const seen = await night(21, 0, { plan: HUMAN_ROW_PLAN });
  const where = `other: ${String(seen.other ?? "").slice(0, 600)}`;

  assert.deepEqual(seen.endedWhileWorkMoved, [], where);
  assert.match(readFileSync(planFile(seen.repo), "utf8"), /- \[x\] \*\*Task C\*\*/, `Report was built. ${where}`);
});
