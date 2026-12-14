// The soak test: whole tasks, run stage after stage against the real pb CLI and the built stages, with stand-in agents
// that make the mistakes real agents make (a file they forget to list, a shared fixture they rewrite, an older test they
// change too early, a stub left behind, a crash, a flaky test). Each task must end done and correct, or at a decision that
// is the human's to make: never at a stop pb's own process raised. Every case replays a live stop of pb's own build
// (2026-12-01 to 2026-12-09), which strict checks inside the steps turned into a stop; pb is strict only at the edges now
// (docs/design/strict-at-the-edges.md).
import "./slow-tier.mjs";
import "./isolated-tmpdir.mjs";
import { after } from "node:test";
import { test } from "./test-parts.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { headOf } from "../../shared-node/checkpoint.mjs";
import { env, ignorePlan, pbWithEnv, pushFromSecondClone } from "./cli-repo-fixture.mjs";
import { installGhShim } from "./gh-shim-fixture.mjs";
import { GATE, git as unitGit, readUnitRecord } from "./publish-fixture.mjs";
import { changeUnit, draftOpenPublishRun, planFile, publishRun, taskRecord, withPlan } from "./publishable-unit-fixture.mjs";
import { runScript } from "./harness.mjs";
import { ROOT, STAGE_SCRIPT, agents, git, gitEnv, makeRepo, removeTempDirs, row } from "./real-cli-repo.mjs";
import { SAFETY_NET_SCRIPT, gateStart, pb } from "./built-then-broken.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";
import { CANNOT_GO_ON_STOPS, DECISION_STOPS } from "../../shared-node/stop-codes.mjs";

after(removeTempDirs);

const SCRIPTS = {
  "code-tdd": STAGE_SCRIPT,
  "code-safety-net": SAFETY_NET_SCRIPT,
  "code-refactor-scope": join(ROOT, "workflows", "code-refactor-scope.js"),
  "code-refactor-apply": join(ROOT, "workflows", "code-refactor-apply.js"),
};
const ledgerPathOf = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
const dirty = (repo) => git(repo.dir, "status", "--porcelain", "--untracked-files=all").split("\n").filter((line) => line !== "" && !line.slice(3).startsWith(".pairingbuddy/"));
const GOOD_FIXTURE = "export const fixture = 'good fixture';\n";
const BROKEN_FIXTURE = "export const fixture = 'rewritten';\n";

// ---------- the repo ----------

// A repo with an older test outside the task (tests/b.mjs::older), which passes while src.mjs keeps its older line and the
// shared fixture is good; the task's tests t0 and t1 pass once their file holds the real test and src.mjs the change.
function soakRepo({ taskType = "bug_fix", outcomes = {}, setup = () => {} } = {}) {
  const repo = makeRepo({ taskType });
  repo.write("src.mjs", "seed\nkeeps older\n");
  repo.write("tests/fixture.mjs", GOOD_FIXTURE);
  repo.write("tests/b.mjs", 'import { fixture } from "./fixture.mjs";\ntest("older", () => {});\n');
  setup(repo);
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "older code and tests");
  repo.soakOutcomes = (more = {}) => repo.outcomes({
    marks: true,
    byContent: { t0: ["the change"], t1: ["the change"] },
    ...more,
    needsFiles: { "tests/b.mjs::older": [["src.mjs", "keeps older"], ["tests/fixture.mjs", "good fixture"]], ...(more.needsFiles ?? {}) },
  });
  repo.soakOutcomes(outcomes);
  // Nobody answers: the run goes on under auto, as an unattended build does.
  updateLedger(ledgerPathOf(repo), (ledger) => ({
    ...ledger,
    tree: { at: {} },
    policy: { mode: "auto", source: "permission_mode" },
    stages: [{ name: "intake", status: "done", attempt: 1 }, ...ledger.stages],
    gates: { "G:type": { source: "auto" }, "G:scenarios": { source: "auto" } },
  }));
  return repo;
}

// The line a RED writes for its test, keeping the other tests of the file as they are.
function writeReal(repo, file, id) {
  let text = "";
  try {
    text = git(repo.dir, "show", `:${file}`);
  } catch {
    text = "";
  }
  const lines = (text === "" ? [] : text.split("\n")).filter((line) => line !== "" && line !== "seed");
  const kept = lines.filter((line) => line !== `placeholder ${id}` && line !== `real ${id}`);
  repo.write(file, `${[...kept, `real ${id}`].sort().join("\n")}\n`);
}

// ---------- the agents ----------

// Agents that do their job, unless a hook for their role says otherwise (a hook returning undefined leaves the default).
// tries counts each role's calls per test, so a hook can misbehave on the first tries only.
function stand(repo, hooks = {}) {
  const tries = {};
  const act = (role, key, prompt) => {
    const id = key.split(".")[2];
    const name = `${role} ${id}`;
    tries[name] = (tries[name] ?? 0) + 1;
    const hooked = hooks[role]?.(id, tries[name], prompt);
    if (hooked !== undefined) return hooked;
    if (role === "create-test-placeholders") {
      const now = git(repo.dir, "show", "HEAD:tests/a.mjs");
      if (!now.includes(" t0")) repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0"), row("t1")] };
    }
    if (role === "implement-tests" && id !== "-") {
      writeReal(repo, "tests/a.mjs", id);
      return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code" && id !== "-") {
      repo.write("src.mjs", "the change\nkeeps older\n");
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    }
    // A mend of a red suite: the code side puts the shared fixture back; the test side lists new test files.
    if (role === "implement-code") {
      repo.write("tests/fixture.mjs", GOOD_FIXTURE);
      return { commit_subject: "mend: the fixture checks what it checked", files_changed: ["tests/fixture.mjs"] };
    }
    if (role === "implement-tests") return { commit_subject: "mend: nothing on the test side", files_changed: [], ambiguity: "nothing to mend here" };
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    if (role === "lens") return { ambiguity: null, not_checked: null, findings: [] };
    if (role === "update-documentation") return { ambiguity: "", notes: "", commit_subject: "docs: nothing", files_changed: [], no_change_reason: "no doc names this" };
    if (role === "scope-refactoring") return { notes: "", code_issues: [{ file: "src.mjs", issue_type: "rename", description: "name the seed line", suggestion: "call it renamed" }], test_issues: [] };
    if (role === "refactor-code") {
      repo.write("src.mjs", "renamed\nkeeps older\n");
      return { commit_subject: "refactor: name the seed line", files_changed: ["src.mjs"], approach: "rename", notes: "" };
    }
    throw new Error(`unexpected agent ${role} ${key}`);
  };
  return { act, tries };
}

// ---------- driving a whole task ----------

const START = /pairingbuddy:(\S+) by name with the args \{"attempt":(\d+)/;

// Runs the task the way the session does: the stage pb names, through the real gate, then the next, until the task can
// end, a gate needs the human, or the run stops. Returns how it ended.
async function drive(repo, act, { first = "code-tdd", wrap = (agent) => agent } = {}) {
  const agent = wrap(agents(repo, act));
  await runScript(SCRIPTS[first], { args: { attempt: 1, pluginRoot: ROOT, task: { description: "the change" } }, agent });
  for (let step = 0; step < 16; step += 1) {
    const ledger = repo.ledger();
    if (ledger.stop !== null) return { stop: ledger.stop };
    const { action } = pb(repo, "status", "--action");
    const start = START.exec(action);
    if (start !== null) {
      const [, name, attemptText] = start;
      const attempt = Number(attemptText);
      const started = gateStart(repo, name, attempt);
      assert.equal(started.decision, "allow", `the gate starts ${name}: ${started.text}`);
      updateLedger(ledgerPathOf(repo), (current) => ({ ...current, stage: { ...current.stage, runId: `wf_${name}_${attempt}` } }));
      await runScript(SCRIPTS[name], { args: { attempt, pluginRoot: ROOT, task: { description: "the change" } }, agent });
      continue;
    }
    if (/is due\. Run .*gate eval/.test(action)) {
      const evaluated = pb(repo, "gate", "eval");
      if (evaluated.result === "needs-human") return { decision: evaluated };
      continue;
    }
    if (/Run .*task end/.test(action)) return { done: true };
    return { action };
  }
  throw new Error("the task never ended");
}

// The end a well-run task reaches: nothing stopped, the task can end, the full suite is green, nothing is left behind.
function assertDone(repo, ended) {
  assert.ok(ended.done, `the task ends done: ${JSON.stringify(ended).slice(0, 1200)} advice: ${JSON.stringify(repo.ledger().advice ?? []).slice(0, 3000)}`);
  assert.equal(pb(repo, "test", "--full").passed, true, "the full suite is green at the end");
  assert.deepEqual(dirty(repo), [], "nothing is left uncommitted");
}

// A stop is either the human's call (a decision at the edge) or pb unable to go on at all: a stop from pb's own process
// inside a step is never one of them.
function assertDecision(ended, code) {
  const stop = ended.stop;
  assert.ok(stop !== undefined, `the run waits on the human: ${JSON.stringify(ended).slice(0, 600)}`);
  assert.ok(DECISION_STOPS.includes(stop.code), `${stop.code} is a decision for the human: ${stop.reason}`);
  assert.equal(stop.code, code);
  assert.ok(Array.isArray(stop.options) && stop.options.length > 0, "the stop says what the human can do");
}

// ---------- the cases ----------

const CASES = [
  {
    name: "a task whose agents do their job",
    hooks: () => ({}),
  },
  {
    // Task 115d (2026-12-01) and Task 115d2 (2026-12-05): a step that changes a file and does not list it.
    name: "a GREEN that also writes a file it never lists",
    hooks: (repo) => ({
      "implement-code": (id) => {
        if (id === "-") return undefined;
        repo.write("src.mjs", "the change\nkeeps older\n");
        repo.write("scratch.mjs", "export const scratch = 1;\n");
        return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
      },
    }),
  },
  {
    // Task 115d2 (2026-12-03): a RED that rewrote the shared fixture, breaking about 30 tests outside the task.
    name: "a RED that rewrites a shared fixture and breaks an older test outside the task",
    hooks: (repo) => ({
      "implement-tests": (id) => {
        if (id !== "t0") return undefined;
        writeReal(repo, "tests/a.mjs", id);
        repo.write("tests/fixture.mjs", BROKEN_FIXTURE);
        return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs", "tests/fixture.mjs"] };
      },
    }),
  },
  {
    // Task 115d2 (2026-12-07): the placeholders step put a test in a new file the repo's suite list does not name.
    name: "placeholders that put a test in a new file the suite list does not name",
    setup: (repo) => {
      repo.write("tests/registry.mjs", 'import { readdirSync } from "node:fs";\ntest("every_file_listed", () => readdirSync("tests"));\n');
      repo.write("tests/registry.txt", "tests/a.mjs\ntests/b.mjs\ntests/fixture.mjs\ntests/registry.mjs\n");
    },
    outcomes: { registry: { test: "tests/registry.mjs::every_file_listed", dir: "tests", list: "tests/registry.txt" }, inFile: { t1: "tests/c.mjs" } },
    hooks: (repo) => ({
      "create-test-placeholders": () => {
        repo.write("tests/a.mjs", "placeholder t0\n");
        repo.write("tests/c.mjs", "placeholder t1\n");
        return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs", "tests/c.mjs"], tests: [row("t0"), { ...row("t1"), test_file: "tests/c.mjs" }] };
      },
      "implement-tests": (id) => {
        if (id === "-") {
          repo.write("tests/registry.txt", "tests/a.mjs\ntests/b.mjs\ntests/c.mjs\ntests/fixture.mjs\ntests/registry.mjs\n");
          return { commit_subject: "mend: list the new test file", files_changed: ["tests/registry.txt"] };
        }
        writeReal(repo, id === "t1" ? "tests/c.mjs" : "tests/a.mjs", id);
        return { commit_subject: `cover ${id}`, files_changed: [id === "t1" ? "tests/c.mjs" : "tests/a.mjs"] };
      },
    }),
  },
  {
    // Rework 1 in T11w (2026-12-08): the task changes an older test, and the RED of another test rewrites it first.
    name: "a rework whose RED for a new test also rewrites the older test the task changes",
    setup: (repo) => repo.write("tests/old.mjs", 'test("old", () => {\nreal old v1\n});\n'),
    outcomes: { versions: { "tests/old.mjs::old": { "real old v1": [], "real old v2": ["the change"] } } },
    hooks: (repo) => {
      const older = { test_id: "old-updated", test_case_id: "old-updated", scenario_id: "s1", runner_id: "fake", test_file: "tests/old.mjs", test_function: "old", existing: true };
      return {
        "create-test-placeholders": () => {
          const now = git(repo.dir, "show", "HEAD:tests/a.mjs");
          if (!now.includes(" t0")) repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
          return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0"), row("t1"), older] };
        },
        "implement-tests": (id) => {
          if (id === "old-updated") {
            repo.write("tests/old.mjs", 'test("old", () => {\nreal old v2\n});\n');
            return { commit_subject: "the older test expects the change", files_changed: ["tests/old.mjs"] };
          }
          if (id !== "t0") return undefined;
          writeReal(repo, "tests/a.mjs", id);
          repo.write("tests/old.mjs", 'test("old", () => {\nreal old v2\n});\n');
          return { commit_subject: "cover t0", files_changed: ["tests/a.mjs", "tests/old.mjs"] };
        },
      };
    },
    scenarios: [{ test_case_id: "old-updated", description: "The older test old expects the change" }, { test_case_id: "t0", description: "t0" }, { test_case_id: "t1", description: "t1" }],
  },
  {
    // A GREEN whose agent misses on every try of the first round: the test is left for the build's end, not stopped on.
    name: "a GREEN refused on every try of its first round, which lands when the build's end rebuilds it",
    hooks: (repo) => {
      let rounds = 0;
      return {
        "implement-code": (id) => {
          if (id !== "t0") return undefined;
          rounds += 1;
          repo.write("src.mjs", rounds <= 3 ? `msg: try ${rounds}\nkeeps older\n` : "the change\nkeeps older\n");
          return { commit_subject: "make t0 pass", files_changed: ["src.mjs"] };
        },
      };
    },
  },
  {
    name: "agents that crash (come back with nothing) on their first try",
    hooks: () => ({
      "implement-tests": (id, tries) => (tries === 1 && id !== "-" ? null : undefined),
      "implement-code": (id, tries) => (tries === 1 && id !== "-" ? null : undefined),
    }),
  },
  {
    // A test outside the task that fails on one run and passes on the next, on the same code.
    name: "a flaky test outside the task",
    outcomes: { flips: ["tests/b.mjs::flaky"] },
    hooks: () => ({}),
  },
  {
    // Task 115d2 (2026-12-07): a RED whose test file does not load fails for the wrong reason.
    name: "a RED whose test file does not load on its first try",
    hooks: (repo) => ({
      "implement-tests": (id, tries) => {
        if (id !== "t0" || tries > 1) return undefined;
        repo.write("tests/a.mjs", "real t0 BROKEN\nplaceholder t1\n");
        return { commit_subject: "cover t0", files_changed: ["tests/a.mjs"] };
      },
    }),
  },
  {
    // 2026-12-07: a runner whose output never names its tests stopped the run as a config problem.
    name: "a runner whose output never names a test",
    outcomes: { quiet: true },
    hooks: () => ({}),
  },
  {
    // 2026-12-05: pb's call of one test failed where the test's file runs fine; the run stopped as pb's own check.
    name: "pb's call of a single test failing while its file runs fine",
    outcomes: { selectedExit: 3 },
    hooks: () => ({}),
  },
  {
    // A test no code can make pass: the build's end is the human's decision, with what was tried.
    name: "a test no code can make pass",
    outcomes: { byContent: { t0: ["the change"], t1: ["the change", "never written"] } },
    hooks: () => ({}),
    decision: "tests-not-built",
  },
];

for (const { name, hooks, setup, outcomes, scenarios, decision } of CASES) {
  test(`soak: ${name}`, async () => {
    const repo = soakRepo({ outcomes, setup: (r) => setup?.(r) });
    if (scenarios !== undefined) repo.artifact("code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1", { scenarios: [{ scenario_id: "s1", description: "the change", test_cases: scenarios }], family: [], family_none_reason: "no other place shares the mechanism" });
    const ended = await drive(repo, stand(repo, hooks(repo)).act);
    if (decision === undefined) assertDone(repo, ended);
    else assertDecision(ended, decision);
  });
}

// Live T8a safety net (2026-12-12): the review found one problem and its fix's checkpoint ran as a job that outlived pb's
// wait. The runner ran it again, as pb said to, and pb said "still running" once more. Counted as two commands, the stage
// resumed past the end of its call, ran an empty one, took that for a step with nothing usable, and stopped step-failed,
// though the job had committed the fix. The same words waited on twice are one command, collected on the next call.
test("soak: a safety-net fix whose checkpoint is still running twice is collected, and the task ends", async () => {
  const repo = soakRepo();
  let found = false;
  const hooks = {
    lens: (id) => {
      if (found || id !== "code") return undefined;
      found = true;
      return { ambiguity: null, not_checked: null, findings: [{ rule: "names say what they hold", severity: "medium", kind: "fix-here", title: "The seed line has no name", claim: "src.mjs keeps an unnamed line", where: "src.mjs:1" }] };
    },
    refuter: (id) => ({ finding_id: id, verdict: "survives", reason: "it holds", ambiguity: null, not_checked: null }),
    "course-checker": (_id, _tries, prompt) => ({ finding_id: /"id":\s*"([^"]+)"/.exec(prompt)[1], verdict: "better", mistake: "none", what_went_wrong: "" }),
    "refactor-code": () => {
      repo.write("src.mjs", "the change\nkeeps older\nnamed\n");
      return { commit_subject: "refactor: name the seed line", files_changed: ["src.mjs"], approach: "name it", notes: "", no_change_reason: "" };
    },
  };
  // The runner of the fix's checkpoint is cut short twice by pb's wait, as live: the job's suite outlives both waits.
  const slowAgent = agents(repo, () => null, { ...gitEnv(), PB_JOB_WAIT_MS: "50" });
  let waited = false;
  const wrap = (agent) => async (prompt, opts) => {
    if (waited || opts.agentType !== "pairingbuddy:runner" || !/ checkpoint --step fix /.test(prompt)) return agent(prompt, opts);
    waited = true;
    writeFileSync(join(repo.dir, ".git", "slow"), "3000");
    await slowAgent(prompt, opts);
    return slowAgent(prompt, opts);
  };

  const ended = await drive(repo, stand(repo, hooks).act, { wrap });

  assert.ok(found, "the review found the problem");
  assertDone(repo, ended);
  assert.match(git(repo.dir, "log", "--format=%s"), /refactor: name the seed line/, "the fix the job committed stands");
});

// Task 115d (2026-12-01): a new test file's suite listing left uncommitted made the session commit it by hand, and that
// commit then sat outside every task. The RED that makes the file lists the registry with it, so both land in one commit
// of the task and the task ends with nothing to commit by hand.
test("soak: a RED in a new test file commits the suite listing with the test", async () => {
  const repo = soakRepo({
    setup: (r) => {
      r.write("tests/registry.mjs", 'import { readdirSync } from "node:fs";\ntest("every_file_listed", () => readdirSync("tests"));\n');
      r.write("tests/registry.txt", "tests/a.mjs\ntests/b.mjs\ntests/fixture.mjs\ntests/registry.mjs\n");
    },
    outcomes: { registry: { test: "tests/registry.mjs::every_file_listed", dir: "tests", list: "tests/registry.txt" }, inFile: { t1: "tests/c.mjs" } },
  });
  const s = stand(repo, {
    "create-test-placeholders": () => {
      repo.write("tests/a.mjs", "placeholder t0\n");
      repo.write("tests/c.mjs", "placeholder t1\n");
      repo.write("tests/registry.txt", "tests/a.mjs\ntests/b.mjs\ntests/c.mjs\ntests/fixture.mjs\ntests/registry.mjs\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs", "tests/c.mjs", "tests/registry.txt"], tests: [row("t0"), { ...row("t1"), test_file: "tests/c.mjs" }] };
    },
    "implement-tests": (id) => {
      if (id === "-") return undefined;
      writeReal(repo, id === "t1" ? "tests/c.mjs" : "tests/a.mjs", id);
      return { commit_subject: `cover ${id}`, files_changed: [id === "t1" ? "tests/c.mjs" : "tests/a.mjs"] };
    },
  });
  const ended = await drive(repo, s.act);
  assertDone(repo, ended);
  const listedIn = git(repo.dir, "log", "--format=%H", "--", "tests/registry.txt").split("\n").filter(Boolean);
  const madeIn = git(repo.dir, "log", "--format=%H", "--diff-filter=A", "--", "tests/c.mjs").split("\n").filter(Boolean);
  assert.ok(madeIn.length === 1 && listedIn.includes(madeIn[0]), "the listing lands in the commit that makes the test file");
  const commits = new Set(repo.ledger().commits);
  for (const sha of listedIn.filter((sha) => sha !== listedIn.at(-1))) assert.ok(commits.has(sha), `the listing commit ${sha.slice(0, 7)} is the task's`);
});

// Task 116 (2026-12-13): the safety net's review left three findings no fix answered, all test style or a repeat, and
// G:task-end asked the human; the session asked and waited all night. Under auto with a unit open the task ends: a style
// point is accepted with a note, a real problem waits on the unit's questions, and one that can lose work is queued with
// pb's own Rework, so the next task boundary reworks it.
test("soak: a task whose review leaves a style point, a real problem and a loss-of-work problem unfixed ends, and queues them", async () => {
  const repo = soakRepo();
  const findings = [
    { rule: "test names state the behaviour", severity: "medium", kind: "fix-here", title: "Usage test depends on CLI usage text", claim: "the test matches the usage wording", where: "tests/a.mjs:2" },
    { rule: "behaviour stays as it was", severity: "medium", kind: "risk", title: "The older line is dropped on rerun", claim: "a second run drops keeps older", where: "src.mjs:2" },
    { rule: "never lose work", severity: "medium", kind: "risk", title: "Cleanup deletes an unmerged branch", claim: "branch -D runs when the head sha is missing", where: "src.mjs:1", loses_work: true },
  ];
  const s = stand(repo, {
    lens: (id) => (id === "code" ? { ambiguity: null, not_checked: null, findings } : undefined),
    refuter: (id) => ({ finding_id: id, verdict: "survives", reason: "it holds", ambiguity: null, not_checked: null }),
    "course-checker": (_id, _tries, prompt) => ({ finding_id: /"id":\s*"([^"]+)"/.exec(prompt)[1], verdict: "wrong-direction", mistake: "missed-finding", what_went_wrong: "the finding still stands" }),
    "refactor-code": () => {
      repo.write("src.mjs", "the change\nkeeps older\ntried\n");
      return { commit_subject: "fix: try the findings", files_changed: ["src.mjs"], approach: "try", notes: "", no_change_reason: "" };
    },
  });

  const ended = await drive(repo, s.act);

  assertDone(repo, ended);
  const unit = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8"));
  const texts = (unit.questions ?? []).map(({ ambiguity }) => ambiguity).join(" | ");
  assert.match(texts, /The older line is dropped on rerun/);
  assert.match(texts, /Cleanup deletes an unmerged branch/);
  assert.doesNotMatch(texts, /Usage test depends/);
  assert.equal(unit.questions.find(({ ambiguity }) => /Cleanup deletes/.test(ambiguity)).answer, "Rework them in this unit");
  assert.match(unit.acceptedFindings.map(({ finding }) => finding).join(" "), /Usage test depends on CLI usage text/);
});

// ---------- a new feature: the per-cycle refactor too ----------

test("soak: a new feature whose cycle refactor keeps breaking a test is left as is, and the task ends", async () => {
  const repo = soakRepo({ taskType: "new_feature" });
  const finding = { rule: "R", severity: "medium", kind: "fix-here", focus: "code-quality", title: "Name the change", claim: "the change line has no name", where: "src.mjs:1" };
  const s = stand(repo, {
    lens: (item) => (item === "t0" ? { ambiguity: null, not_checked: null, findings: [finding] } : undefined),
    refuter: () => ({ verdict: "survives", reason: "it shows", not_checked: null }),
    "refactor-code": () => {
      repo.write("src.mjs", "the renamed change\n");
      return { commit_subject: "refactor: name it", files_changed: ["src.mjs"], approach: "rename", notes: "" };
    },
  });
  const ended = await drive(repo, s.act);
  assertDone(repo, ended);
});

// ---------- refactoring ----------

function refactoringRepo() {
  const repo = makeRepo({ taskType: "refactoring" });
  repo.write("src.mjs", "seed\nkeeps older\n");
  repo.write("tests/b.mjs", 'test("older", () => {});\n');
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "older code and tests");
  repo.outcomes({ marks: true, needsFiles: { "tests/b.mjs::older": [["src.mjs", "keeps older"]] } });
  updateLedger(ledgerPathOf(repo), (ledger) => ({
    ...ledger,
    tree: { at: {} },
    policy: { mode: "auto", source: "permission_mode" },
    stage: { name: "code-refactor-scope", status: "active", runId: "wf_scope", attempt: 1, startedAt: null },
    stages: [{ name: "intake", status: "done", attempt: 1 }],
    gates: { "G:type": { source: "auto" } },
  }));
  return repo;
}

test("soak: a refactoring step that breaks a test on its first try, then lands", async () => {
  const repo = refactoringRepo();
  const s = stand(repo, {
    "refactor-code": (id, tries) => {
      repo.write("src.mjs", tries === 1 ? "renamed\n" : "renamed\nkeeps older\n");
      return { commit_subject: "refactor: name the seed line", files_changed: ["src.mjs"], approach: "rename", notes: "" };
    },
  });
  const ended = await drive(repo, s.act, { first: "code-refactor-scope" });
  assertDone(repo, ended);
  assert.match(git(repo.dir, "show", "HEAD:src.mjs"), /renamed/);
});

// Under auto with a unit open the task ends, and the undone step waits on the unit's questions for the human.
test("soak: a refactoring step refused on every try is left as is, the task ends, and the step waits on the unit's questions", async () => {
  const repo = refactoringRepo();
  const s = stand(repo, {
    "refactor-code": () => {
      repo.write("src.mjs", "renamed\n");
      return { commit_subject: "refactor: name the seed line", files_changed: ["src.mjs"], approach: "rename", notes: "" };
    },
  });
  const ended = await drive(repo, s.act, { first: "code-refactor-scope" });
  assert.ok(ended.done, `the task ends: ${JSON.stringify(ended).slice(0, 800)}`);
  const unit = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "utf8"));
  assert.match((unit.questions ?? []).map(({ ambiguity }) => ambiguity).join(" | "), /left 1 refactoring step undone/);
  assert.deepEqual(dirty(repo), []);
  assert.equal(pb(repo, "test", "--full").passed, true);
});

test("every stop code is either a decision for the human or pb unable to go on, never both", async () => {
  const { STOP_CODES } = await import("../../shared-node/stop-codes.mjs");
  for (const code of STOP_CODES) assert.equal(Number(DECISION_STOPS.includes(code)) + Number(CANNOT_GO_ON_STOPS.includes(code)), 1, code);
});

// ---------- the unit end ----------
//
// The same promise from the publish run on: a unit whose tasks are done ends published, or at a decision that is the human's
// to make, never at a stop or a refusal pb's own process raised. Every case replays a stop of pb's own build at the unit end
// (2026-12-10 to 2026-12-12). The session is played by following pb status --action; the human approves G:publish, settles
// nothing themselves and answers no other way. A task the unit gains runs through the task stages, which the cases above
// soak, so here it is opened and then finished the way pb task end leaves a finished task.

const UNIT_PLAN_PATH = ".pairingbuddy/plan.md";
const UNIT_PLAN = ["# Plan", "", "## Tasks", "", "### Tracer 1: Export", "", "#### PR: Export", "", "- [x] **Task A**", "", "  Add the export.", ""].join("\n");

function unitAtPublish(options = {}) {
  const unit = publishRun(options);
  withPlan(unit.repo, UNIT_PLAN);
  // A chore needs no runner that selects one test, which the fixture's runner cannot.
  changeUnit(unit.repo, { type: "chore" });
  return unit;
}

// A suite the repo runs (node fake.mjs) kept out of git, logging each start under .pairingbuddy/ so the tree stays clean.
const SUITE_LOG = ".pairingbuddy/suite-calls.log";
function withSuite(repo, body) {
  ignorePlan(repo.dir, "fake.mjs");
  writeFileSync(join(repo.dir, "fake.mjs"), `import { appendFileSync } from "node:fs";\nappendFileSync(${JSON.stringify(SUITE_LOG)}, "run\\n");\n${body}\n`);
  return () => (existsSync(join(repo.dir, SUITE_LOG)) ? readFileSync(join(repo.dir, SUITE_LOG), "utf8").split("\n").filter(Boolean).length : 0);
}

// A case can have some tasks also write a file another unit writes too: (title) => a file name, or null.
let sharedFileOf = () => null;
const MARKER = /^(?:<<<<<<< |=======$|>>>>>>> )/;

// What a finished task leaves: its run opened from the plan, its commit, its ticked box and its record with a green suite.
// A task that resolves merge conflicts keeps both sides of each marked file, as an agent that reads them would.
function finishPlannedTask(repo, title, run) {
  const opened = run("run", "open", "--kind", "code", "--plan", UNIT_PLAN_PATH);
  assert.equal(opened.code, 0, `the task's run opens: ${opened.stderr}`);
  rmSync(join(repo.dir, ".pairingbuddy", "run", "task"), { recursive: true, force: true });
  const file = `task-${readUnitRecord(repo).tasks.length}.txt`;
  writeFileSync(join(repo.dir, file), `${title}\n`);
  unitGit(repo, "add", file);
  const shared = sharedFileOf(title);
  if (shared !== null) {
    writeFileSync(join(repo.dir, shared), `${title}\n`);
    unitGit(repo, "add", shared);
  }
  if (/resolve the conflicts/.test(title)) {
    let listed = "";
    try {
      listed = unitGit(repo, "grep", "-l", "-e", "^<<<<<<< ");
    } catch {
      listed = "";
    }
    for (const marked of listed.split("\n").filter(Boolean)) {
      const text = readFileSync(join(repo.dir, marked), "utf8");
      writeFileSync(join(repo.dir, marked), text.split("\n").filter((line) => !MARKER.test(line)).join("\n"));
      unitGit(repo, "add", marked);
    }
  }
  unitGit(repo, "commit", "-q", "-m", `feat: ${title.slice(0, 40)}`);
  const head = headOf(repo.dir);
  writeFileSync(planFile(repo), readFileSync(planFile(repo), "utf8").replace(`- [ ] **${title}**`, `- [x] **${title}**`));
  const unit = readUnitRecord(repo);
  changeUnit(repo, { tasks: [...unit.tasks, taskRecord(head, { title })], commits: [...unit.commits, head] });
}

// Plays the session from pb status --action until the unit is published, or the run waits on the human.
function driveUnitEnd(unit, { beforeEach = () => {}, unitStatus } = {}) {
  const { repo, draft } = unit;
  const gh = installGhShim();
  const run = (...args) => pbWithEnv(repo, gh.env({ PAIRINGBUDDY_GATE_POLICY: undefined }), ...args);
  const seen = { publishCalls: 0, asked: [] };
  for (let step = 0; step < 40; step += 1) {
    beforeEach(step);
    const status = run("status", "--action");
    assert.equal(status.code, 0, status.stderr);
    const { action } = JSON.parse(status.stdout);
    if (/refused on the state the run is in now/.test(action)) return { ...seen, waits: action };
    if (/is a human task|config propose/.test(action)) return { ...seen, waits: action };
    if (/Run node \S+ publish\b/.test(action)) {
      seen.publishCalls += 1;
      const out = run("publish");
      if (out.code === 0 && JSON.parse(out.stdout).result === "published") return { ...seen, published: JSON.parse(out.stdout) };
      continue;
    }
    if (/run open --kind publish/.test(action)) {
      assert.equal(run("run", "open", "--kind", "publish").code, 0);
      draftOpenPublishRun(repo, { draft });
      continue;
    }
    if (/Run node \S+ gate eval/.test(action)) {
      const evaluated = JSON.parse(run("gate", "eval").stdout);
      if (evaluated.result === "needs-human") {
        seen.asked.push(evaluated.gate);
        assert.equal(run("human", "approve", evaluated.gate).code, 0);
      }
      continue;
    }
    if (/Run node \S+ unit status/.test(action)) {
      (unitStatus ?? (() => run("unit", "status")))();
      unitStatus = undefined;
      continue;
    }
    if (/plan next/.test(action)) {
      const result = run("plan", "next", UNIT_PLAN_PATH);
      if (result.code !== 0) return { ...seen, waits: result.stderr };
      const out = JSON.parse(result.stdout);
      for (const { n, answer } of out.answered ?? []) assert.equal(run("question", "settle", String(n), /^rework/i.test(answer) ? "--rework" : "--keep").code, 0);
      if (out.next) finishPlannedTask(repo, out.next.title, run);
      continue;
    }
    return { ...seen, other: action };
  }
  throw new Error("the unit end never ended");
}

const REWORK_ANSWER = { gate: "session", task: "Task A", step: "the session", ambiguity: "Should the export also write JSON?", answer: "Rework: write JSON too", answeredAt: "2026-12-12T10:00:00.000Z" };

const assertPublished = (ended) => assert.ok(ended.published, `the unit is published: ${JSON.stringify(ended).slice(0, 1500)}`);

// 2026-12-11: a two-line commit the session made between stages sat outside every task, and publish refused it for 18 hours.
test("soak: the unit end publishes a branch holding a commit made outside any task", () => {
  const unit = unitAtPublish({ unrecordedCommit: true });
  const ended = driveUnitEnd(unit);
  assertPublished(ended);
  assert.equal(ended.published.outsideTasks.length, 1);
});

// 2026-12-10: past 20 questions, a new one was kept only as a count; the human's Rework answer to it had no way in.
test("soak: the unit end runs a Rework the human answered as its 21st question, then publishes", () => {
  const unit = unitAtPublish();
  const settled = Array.from({ length: 20 }, (_, i) => ({ ...REWORK_ANSWER, ambiguity: `Earlier doubt ${i + 1}?`, answer: "Fine as is", settled: "keep" }));
  changeUnit(unit.repo, { questions: [...settled, REWORK_ANSWER] });
  const ended = driveUnitEnd(unit);
  assertPublished(ended);
  assert.match(readFileSync(planFile(unit.repo), "utf8"), /- \[x\] \*\*Rework 1 in Export/);
});

// 2026-12-11: after a refused publish, status and the stop hook said "run pb publish" again for 18 hours.
test("soak: a publish refused over the human's own uncommitted file waits on the human, and is never run again", () => {
  const unit = unitAtPublish();
  writeFileSync(join(unit.repo.dir, "notes.txt"), "the human's own work\n");
  const ended = driveUnitEnd(unit);
  assert.ok(ended.waits, `the run waits on the human: ${JSON.stringify(ended).slice(0, 800)}`);
  assert.match(ended.waits, /notes\.txt/);
  assert.equal(ended.publishCalls, 1, "pb publish ran once");
});

// 2026-12-12: the full suite run as a job started pb's own CLIs, which inherited the job's done file and ended it early.
test("soak: a full suite whose tests start pb, run in the publish run, gives its own result, and the unit publishes", () => {
  const unit = unitAtPublish();
  const runs = withSuite(unit.repo, `import { spawnSync } from "node:child_process";\nspawnSync(process.execPath, [${JSON.stringify(join(ROOT, "cli", "pb.mjs"))}, "status", "--json"]);\nawait new Promise((r) => setTimeout(r, 1500));`);
  const full = pbWithEnv(unit.repo, { PB_JOB_WAIT_MS: "30000" }, "test", "--full");
  assert.equal(full.code, 0, full.stderr);
  assert.equal(JSON.parse(full.stdout).passed, true, `the caller gets the suite's own result: ${full.stdout}`);
  assert.equal(runs(), 1);
  assertPublished(driveUnitEnd(unit));
});

// 2026-12-11: pb unit status ran its ten-minute suite in the session's Bash call, which was killed, twice, and each call
// started the suite again.
test("soak: a base merge whose suite outlives the caller is collected by the next call, run once, and the unit publishes", async () => {
  const unit = unitAtPublish();
  const runs = withSuite(unit.repo, "await new Promise((r) => setTimeout(r, 2000));");
  pushFromSecondClone(unit.repo, "other.txt");
  unitGit(unit.repo, "fetch", "-q", "origin");
  // The session's first call is cut off by its Bash timeout (SIGTERM) once the suite is running.
  const caller = spawn(process.execPath, [join(ROOT, "cli", "pb.mjs"), "unit", "status"], { cwd: unit.repo.dir, env: env(), stdio: "ignore" });
  for (let waited = 0; runs() === 0 && waited < 15_000; waited += 50) await new Promise((resolve) => setTimeout(resolve, 50));
  caller.kill("SIGTERM");
  await new Promise((resolve) => caller.on("exit", resolve));
  const ended = driveUnitEnd(unit, { unitStatus: () => pbWithEnv(unit.repo, { PB_JOB_WAIT_MS: "30000" }, "unit", "status") });
  assertPublished(ended);
  assert.equal(runs(), 1, "the suite ran once");
  assert.ok(ended.asked.includes(GATE), "HEAD moved past the approval, so G:publish was asked again");
});

// 2026-12-12: a base merge whose suite failed; publish said a new task fixes it, and no task could open past the publish run.
test("soak: a base merge whose suite fails gets a task that makes it pass, then the unit publishes", () => {
  const unit = unitAtPublish();
  withSuite(unit.repo, "process.exit(1);");
  pushFromSecondClone(unit.repo, "other.txt");
  unitGit(unit.repo, "fetch", "-q", "origin");
  const ended = driveUnitEnd(unit);
  assertPublished(ended);
  assert.match(readFileSync(planFile(unit.repo), "utf8"), /- \[x\] \*\*Mend 1 in Export: the full suite fails at HEAD/);
});

// 2026-12-12: a base merge that conflicted was aborted, and the session was told to merge and resolve by hand.
test("soak: a base merge that conflicts is merged in marked, a task resolves it, then the unit publishes", () => {
  const unit = unitAtPublish();
  writeFileSync(join(unit.repo.dir, "same.txt"), "ours\n");
  unitGit(unit.repo, "add", "same.txt");
  unitGit(unit.repo, "commit", "-q", "-m", "ours");
  changeUnit(unit.repo, { commits: [...readUnitRecord(unit.repo).commits, headOf(unit.repo.dir)] });
  pushFromSecondClone(unit.repo, "same.txt");
  unitGit(unit.repo, "fetch", "-q", "origin");

  const ended = driveUnitEnd(unit);

  assertPublished(ended);
  assert.match(readFileSync(planFile(unit.repo), "utf8"), /- \[x\] \*\*Mend 1 in Export: resolve the conflicts the merge of origin\/main left/);
  assert.doesNotMatch(readFileSync(join(unit.repo.dir, "same.txt"), "utf8"), /^<<<<<<< /m, "nothing marked was published");
});

// 2026-12-12: the human answered Rework while the publish run was open; settle refused, plan next hid the answer.
test("soak: a Rework answered while the publish run is open is run, then the unit publishes", () => {
  const unit = unitAtPublish();
  changeUnit(unit.repo, { questions: [REWORK_ANSWER] });
  assertPublished(driveUnitEnd(unit));
  assert.match(readFileSync(planFile(unit.repo), "utf8"), /- \[x\] \*\*Rework 1 in Export/);
});

test("soak: a task added to the unit's plan during the publish run is run, then the unit publishes", () => {
  const unit = unitAtPublish();
  writeFileSync(planFile(unit.repo), readFileSync(planFile(unit.repo), "utf8").replace("  Add the export.\n", "  Add the export.\n\n- [ ] **Task B**\n"));
  assertPublished(driveUnitEnd(unit));
  assert.match(readFileSync(planFile(unit.repo), "utf8"), /- \[x\] \*\*Task B\*\*/);
});

test("soak: a [HUMAN] task added to the unit's plan during the publish run waits on the human", () => {
  const unit = unitAtPublish();
  writeFileSync(planFile(unit.repo), readFileSync(planFile(unit.repo), "utf8").replace("  Add the export.\n", "  Add the export.\n\n- [ ] **[HUMAN] Check the CSV by hand**\n"));
  const ended = driveUnitEnd(unit);
  assert.match(ended.waits ?? "", /\[HUMAN\] Check the CSV by hand/, JSON.stringify(ended).slice(0, 600));
  assert.equal(ended.publishCalls, 0, "pb publish never ran past the human's task");
});

// ---------- overnight ----------
// (the cases below run one at a time: sharedFileOf is set per case)
//
// Waiting on the human never stops the work (2026-12-12: the build sat at G:publish all night, with the plan's next units
// untouched). A plan of three units, each depending on the one before; the human is away. pb builds all three, parks each
// at G:publish with nothing pushed, stacks each on the one before's local branch, and ends at the human's queue. Then the
// human approves them all, and pb publishes them in order, parents first. A rework of the first restacks the other two.

const OVERNIGHT_PLAN = [
  "# Plan", "", "## Tasks", "", "### Tracer 1: Data", "",
  "#### PR: Export", "", "- [x] **Task A**", "", "  Add the export.", "",
  "#### PR: Import", "", "Depends on: Export", "", "- [ ] **Task B**", "", "  Add the import.", "",
  "#### PR: Report", "", "Depends on: Import", "", "- [ ] **Task C**", "", "  Add the report.", "",
].join("\n");

const parkedIdsOf = (repo) => {
  const dir = join(repo.dir, ".pairingbuddy", "parked");
  return existsSync(dir) ? readdirSync(dir).filter((id) => existsSync(join(dir, id, "parked.json"))).sort() : [];
};
const parkedEntry = (repo, id) => JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "parked", id, "parked.json"), "utf8"));
const unitOpenIn = (repo) => existsSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"));
const slugOf = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-");

// Plays the session from pb status --action; the human answers nothing. Stops at the human's queue, or when nothing is left.
function driveOvernight(unit, overnight = { published: [], views: {} }) {
  const { repo, draft } = unit;
  const gh = installGhShim();
  for (let step = 0; step < 120; step += 1) {
    const url = `https://github.com/example/repo/pull/${100 + overnight.published.length}`;
    const run = (...args) => pbWithEnv(repo, gh.env({ PAIRINGBUDDY_GATE_POLICY: undefined, GH_SHIM_URL: url, GH_SHIM_VIEWS: JSON.stringify(overnight.views) }), ...args);
    const status = run("status", "--action");
    assert.equal(status.code, 0, status.stderr);
    const { action, humanHolds } = JSON.parse(status.stdout);
    if (/\/pb-questions/.test(action ?? "") && humanHolds) return { ...overnight, waits: action, gh };
    const switched = /unit switch (\S+?):/.exec(action ?? "");
    if (/Run node \S+ unit park\b/.test(action ?? "")) assert.equal(run("unit", "park").code, 0);
    else if (switched) assert.equal(run("unit", "switch", switched[1]).code, 0);
    else if (/Run node \S+ publish\b/.test(action ?? "")) {
      const name = readUnitRecord(repo).unit;
      const branch = readUnitRecord(repo).branch;
      const base = readUnitRecord(repo).base;
      const out = run("publish");
      assert.equal(out.code, 0, `publish ${name}: ${out.stderr}`);
      overnight.published.push(name);
      overnight.views[url] = { url, headRefName: branch, baseRefName: base, state: "OPEN" };
      if (!unitOpenIn(repo) && parkedIdsOf(repo).length === 0) return { ...overnight, gh };
    } else if (/run open --kind publish/.test(action ?? "")) {
      assert.equal(run("run", "open", "--kind", "publish").code, 0);
      draftOpenPublishRun(repo, { draft });
    } else if (/Run node \S+ gate eval/.test(action ?? "")) assert.equal(run("gate", "eval").code, 0);
    else if (/Run node \S+ unit status/.test(action ?? "")) run("unit", "status");
    else if (/plan next/.test(action ?? "") || action === null || /No run is open/.test(action ?? "")) {
      const result = run("plan", "next", UNIT_PLAN_PATH);
      if (result.code !== 0) return { ...overnight, other: result.stderr, gh };
      const out = JSON.parse(result.stdout);
      for (const { n, answer } of out.answered ?? []) assert.equal(run("question", "settle", String(n), /^rework/i.test(answer) ? "--rework" : "--keep").code, 0);
      if (out.answered?.length) continue;
      if (!out.next) return { ...overnight, other: JSON.stringify(out), gh };
      if (!unitOpenIn(repo)) assert.equal(run("unit", "open", "--type", "chore", "--slug", slugOf(out.next.unit), "--plan", UNIT_PLAN_PATH).code, 0);
      finishPlannedTask(repo, out.next.title, run);
    } else return { ...overnight, other: action, gh };
  }
  throw new Error("the night never ended");
}

function overnightPlan() {
  const unit = publishRun({ approve: false });
  withPlan(unit.repo, OVERNIGHT_PLAN);
  changeUnit(unit.repo, { type: "chore" });
  withSuite(unit.repo, "");
  return unit;
}

const branchOfUnit = (repo, id) => parkedEntry(repo, id).branch;
const contains = (repo, ancestor, descendant) => {
  try {
    unitGit(repo, "merge-base", "--is-ancestor", ancestor, descendant);
    return true;
  } catch {
    return false;
  }
};

test("soak: overnight, three units are built, each parked at G:publish and stacked on the one before, with nothing pushed", () => {
  const unit = overnightPlan();
  const night = driveOvernight(unit);

  assert.ok(night.waits, `the night ends at the human's queue: ${JSON.stringify(night.other ?? "").slice(0, 600)}`);
  assert.match(night.waits, /3 units wait on the human/);
  const ids = parkedIdsOf(unit.repo);
  assert.deepEqual(ids.map((id) => parkedEntry(unit.repo, id).unit), ["Export", "Import", "Report"]);
  assert.equal(night.gh.prCreates().length, 0, "no pull request was opened");
  assert.equal(night.published.length, 0);
  const [exp, imp, rep] = ids.map((id) => branchOfUnit(unit.repo, id));
  assert.ok(contains(unit.repo, exp, imp), "Import stacks on Export's branch");
  assert.ok(contains(unit.repo, imp, rep), "Report stacks on Import's branch");
  assert.equal(git(unit.repo.dir, "ls-remote", "--heads", "origin", imp), "", "nothing parked was pushed");
  assert.match(readFileSync(planFile(unit.repo), "utf8"), /- \[x\] \*\*Task C\*\*/);
});

test("soak: in the morning the human approves all three, and pb publishes them in order, parents first", () => {
  const unit = overnightPlan();
  const night = driveOvernight(unit);
  for (const id of parkedIdsOf(unit.repo)) assert.equal(pbWithEnv(unit.repo, {}, "human", "parked", id, "publish").code, 0);

  const morning = driveOvernight(unit, { published: [], views: {} });

  assert.ok(night.waits);
  assert.deepEqual(morning.published, ["Export", "Import", "Report"], JSON.stringify(morning.other ?? "").slice(0, 600));
  const bases = morning.gh.prCreates().map(({ argv }) => argv[argv.indexOf("--base") + 1]);
  const heads = morning.gh.prCreates().map(({ argv }) => argv[argv.indexOf("--head") + 1]);
  assert.deepEqual(bases, ["main", heads[0], heads[1]], "each child's pull request goes to its parent's branch");
});

test("soak: a rework the human asks for on the first parked unit is built, and the other two are restacked on it", () => {
  const unit = overnightPlan();
  driveOvernight(unit);
  const [exportId] = parkedIdsOf(unit.repo);
  assert.equal(pbWithEnv(unit.repo, {}, "human", "parked", exportId, "rework", "write JSON too").code, 0);

  const again = driveOvernight(unit);

  assert.ok(again.waits, JSON.stringify(again.other ?? "").slice(0, 800));
  assert.match(again.waits, /3 units wait on the human/);
  assert.match(readFileSync(planFile(unit.repo), "utf8"), /- \[x\] \*\*Rework 1 in Export/);
  const ids = parkedIdsOf(unit.repo);
  const [exp, imp, rep] = ids.map((id) => parkedEntry(unit.repo, id));
  assert.deepEqual([exp.unit, imp.unit, rep.unit], ["Export", "Import", "Report"], "each keeps its place in the queue");
  assert.ok(contains(unit.repo, exp.head, imp.head), "Import is restacked on the reworked Export");
  assert.ok(contains(unit.repo, imp.head, rep.head), "Report is restacked on the restacked Import");
  assert.equal(again.gh.prCreates().length, 0, "nothing was pushed");
});

// A rework of the first parked unit changes a file the second one changed too: restacking the second conflicts. pb merges
// it in with the conflicts marked and a task in the second unit resolves them; the night ends at the human's queue.
test("soak: a rework on the first parked unit that conflicts with the second is resolved by a task, and the night goes on", () => {
  sharedFileOf = (title) => (/^Task B$|^Rework 1 in Export/.test(title) ? "shared.txt" : null);
  try {
    const unit = overnightPlan();
    driveOvernight(unit);
    const [exportId] = parkedIdsOf(unit.repo);
    assert.equal(pbWithEnv(unit.repo, {}, "human", "parked", exportId, "rework", "write JSON too").code, 0);

    const again = driveOvernight(unit);

    assert.ok(again.waits, `the night ends at the human's queue, never stalled: ${JSON.stringify(again.other ?? "").slice(0, 800)}`);
    assert.match(again.waits, /3 units wait on the human/);
    const plan = readFileSync(planFile(unit.repo), "utf8");
    assert.match(plan, /- \[x\] \*\*Mend 1 in Import: resolve the conflicts the merge of \S+ left/);
    const [exp, imp, rep] = parkedIdsOf(unit.repo).map((id) => parkedEntry(unit.repo, id));
    assert.ok(contains(unit.repo, exp.head, imp.head), "Import is restacked on the reworked Export");
    assert.ok(contains(unit.repo, imp.head, rep.head), "Report is restacked on the restacked Import");
    const shared = unitGit(unit.repo, "show", `${imp.head}:shared.txt`);
    assert.doesNotMatch(shared, /^<<<<<<< /m, "Import holds no conflict markers");
    assert.match(shared, /Task B/);
    assert.match(shared, /Rework 1 in Export/);
    assert.equal(again.gh.prCreates().length, 0, "nothing was pushed");
  } finally {
    sharedFileOf = () => null;
  }
});

// ---------- overnight, with the task's own end ----------
//
// Task 116 (2026-12-13): G:task-end inside a unit asked the human about its review's unfixed findings, so the night stopped
// at the first task. A plan of two units; each task's safety-net review leaves a style point, a real problem and one that
// can lose work, and the human never answers. Each task goes through the real pb gate eval and pb task end: G:task-end
// never needs the human (no question box would be shown), both units are built and parked at G:publish with their
// questions, and nothing is pushed.

const TWO_UNIT_PLAN = [
  "# Plan", "", "## Tasks", "", "### Tracer 1: Data", "",
  "#### PR: Export", "", "- [x] **Task A**", "", "  Add the export.", "",
  "#### PR: Import", "", "Depends on: Export", "", "- [ ] **Task B**", "", "  Add the import.", "",
].join("\n");

// One review of the task: the code lens's three findings survive, a fix ran and the course checker did not keep it.
function reviewLeftUnfixed(repo) {
  const artifacts = join(repo.dir, ".pairingbuddy", "run", "task", "artifacts");
  mkdirSync(artifacts, { recursive: true });
  const key = (role, item, round = 1) => `code-safety-net.${role}.${item}.r${round}.a1`;
  const put = (k, body) => writeFileSync(join(artifacts, `${k}.json`), JSON.stringify({ pb_key: k, ambiguity: null, not_checked: null, ...body }));
  const findings = [
    { rule: "test names state the behaviour", severity: "medium", kind: "fix-here", title: "Usage test depends on wording", claim: "the test matches the usage wording", where: "tests/u.mjs:2" },
    { rule: "behaviour stays as it was", severity: "medium", kind: "risk", title: "Rerun drops a line", claim: "a second run drops a line", where: "src.mjs:2" },
    { rule: "never lose work", severity: "medium", kind: "risk", title: "Cleanup deletes an unmerged branch", claim: "branch -D runs on a missing sha", where: "src.mjs:1", loses_work: true },
  ];
  put(key("lens", "code"), { findings });
  for (const lens of ["tests", "existing-behaviour", "corpus-misalignment", "family"]) put(key("lens", lens), { findings: [] });
  findings.forEach((_, i) => put(key("refuter", `code-${i + 1}`), { finding_id: `code-${i + 1}`, verdict: "survives", reason: "it holds" }));
  put(key("fix", "g1", 2), { commit_subject: "fix", files_changed: ["src.mjs"], approach: "try" });
  put(key("course-checker", "g1", 2), { finding_id: "code-1", verdict: "wrong-direction", mistake: "missed-finding", what_went_wrong: "still there" });
}

// A planned task finished the way the session does after its stages: its commit, the full suite, then pb gate eval at
// G:task-end and pb task end. A needs-human there is the question box that held the night.
function finishThroughTaskEnd(repo, title, run, asked) {
  const opened = run("run", "open", "--kind", "code", "--plan", UNIT_PLAN_PATH);
  assert.equal(opened.code, 0, `the task's run opens: ${opened.stderr}`);
  const file = `task-${readUnitRecord(repo).tasks.length}.txt`;
  writeFileSync(join(repo.dir, file), `${title}\n`);
  unitGit(repo, "add", file);
  unitGit(repo, "commit", "-q", "-m", `feat: ${title.slice(0, 40)}`);
  const head = headOf(repo.dir);
  const ledgerPath = join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
  updateLedger(ledgerPath, (ledger) => ({
    ...ledger,
    taskType: "bug_fix",
    policy: { mode: "auto", source: "permission_mode" },
    stage: { name: "code-safety-net", status: "done", runId: "wf_net", attempt: 1, startedAt: null },
    stages: ["intake", "code-scenarios", "code-tdd", "code-safety-net"].map((name) => ({ name, status: "done", attempt: 1 })),
    gates: { "G:type": { source: "auto" }, "G:scenarios": { source: "auto" } },
    commits: [head],
  }));
  reviewLeftUnfixed(repo);
  const full = run("test", "--full");
  assert.equal(full.code, 0, `the full suite runs: ${full.stderr}`);
  const evaluated = JSON.parse(run("gate", "eval").stdout);
  if (evaluated.result === "needs-human") asked.push(`${title}: ${evaluated.reason}`);
  assert.equal(evaluated.result, "auto-pass", `G:task-end never needs the human under auto: ${JSON.stringify(evaluated).slice(0, 600)}`);
  const ended = run("task", "end");
  assert.equal(ended.code, 0, `the task ends: ${ended.stdout} ${ended.stderr}`);
}

test("soak: overnight, two units whose reviews leave unfixed findings are built and parked at G:publish, with their questions, and nothing is pushed", () => {
  const unit = publishRun({ approve: false });
  withPlan(unit.repo, TWO_UNIT_PLAN);
  changeUnit(unit.repo, { type: "chore" });
  withSuite(unit.repo, "");
  const asked = [];
  const { repo, draft } = unit;
  const gh = installGhShim();
  const run = (...args) => pbWithEnv(repo, gh.env({ PAIRINGBUDDY_GATE_POLICY: undefined }), ...args);
  let waits = null;
  for (let step = 0; step < 80 && waits === null; step += 1) {
    const { action, humanHolds } = JSON.parse(run("status", "--action").stdout);
    if (/\/pb-questions/.test(action ?? "") && humanHolds) waits = action;
    else if (/Run node \S+ unit park\b/.test(action ?? "")) assert.equal(run("unit", "park").code, 0);
    else if (/run open --kind publish/.test(action ?? "")) assert.equal(run("run", "open", "--kind", "publish").code, 0);
    else if (/pairingbuddy:pr-draft by name/.test(action ?? "")) draftOpenPublishRun(repo, { draft });
    else if (/Run node \S+ gate eval/.test(action ?? "")) assert.equal(run("gate", "eval").code, 0);
    else if (/plan next/.test(action ?? "") || action === null || /No run is open/.test(action ?? "")) {
      const out = JSON.parse(run("plan", "next", UNIT_PLAN_PATH).stdout);
      for (const { n, answer } of out.answered ?? []) assert.equal(run("question", "settle", String(n), /^rework/i.test(answer) ? "--rework" : "--keep").code, 0);
      if (out.answered?.length) continue;
      assert.ok(out.next, `the plan has a next task: ${JSON.stringify(out)}`);
      if (!unitOpenIn(repo)) assert.equal(run("unit", "open", "--type", "chore", "--slug", slugOf(out.next.unit), "--plan", UNIT_PLAN_PATH).code, 0);
      finishThroughTaskEnd(repo, out.next.title, run, asked);
    } else assert.fail(`an action the night did not expect: ${action}`);
  }

  assert.deepEqual(asked, [], "no question box was needed at any task's end");
  assert.ok(waits, "the night ends at the human's queue");
  assert.match(waits, /2 units wait on the human/);
  const ids = parkedIdsOf(repo);
  assert.deepEqual(ids.map((id) => parkedEntry(repo, id).unit), ["Export", "Import"]);
  assert.equal(gh.prCreates().length, 0, "no pull request was opened");
  const importUnit = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "parked", ids[1], ".pairingbuddy", "run", "unit.json"), "utf8"));
  const texts = (importUnit.questions ?? []).map(({ ambiguity }) => ambiguity).join(" | ");
  assert.match(texts, /Rerun drops a line/);
  assert.match(texts, /Cleanup deletes an unmerged branch/);
  assert.doesNotMatch(texts, /Usage test depends on wording/);
  // pb reworked the loss-of-work problem once on its own; when the rework left it, the human decides it.
  assert.match(readFileSync(planFile(repo), "utf8"), /- \[x\] \*\*Rework 1 in Import/);
  const losing = importUnit.questions.filter(({ ambiguity }) => /Cleanup deletes an unmerged branch/.test(ambiguity));
  assert.ok(losing.some(({ answer }) => answer === undefined), `the second time it waits for the human: ${JSON.stringify(losing)}`);
  assert.match(importUnit.acceptedFindings.map(({ finding }) => finding).join(" "), /Usage test depends on wording/);
});
