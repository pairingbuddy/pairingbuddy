// Every stop the build and the safety net can still record, each with a step's edits left in the tree, then pb stage
// fail, then the next attempt, started through the real gate, with stand-ins that do their job: the attempt starts from
// the last commit, and the stage must finish with a clean tree and no new stop. A step refused past its tries is no stop
// any more (docs/design/strict-at-the-edges.md): tests/js/step-scenarios.test.mjs routes those. Recovery paths added one at a time once
// combined badly live (Task 115d2, 2026-12-05); one rule now covers them (shared-node/attempt-start.mjs). Against the
// built stages and the real pb CLI.
import { STALL_AFTER } from "../../shared-node/limits.mjs";
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import { blockOf, runScript, keyInPrompt } from "./harness.mjs";
import { ROOT, STAGE_SCRIPT, agents, git, makeRepo, removeTempDirs, row } from "./real-cli-repo.mjs";
import { GOOD, SAFETY_NET_SCRIPT, builtThenBroken, pb, stageArgs, startNamed } from "./built-then-broken.mjs";
import { updateLedger } from "../../shared-node/ledger.mjs";
import { gatesFor, reopenStage } from "../../shared-node/gates.mjs";
import { loadStages } from "../../shared-node/stages.mjs";

after(removeTempDirs);

const ledgerPathOf = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "ledger.json");
const status = (repo) => git(repo.dir, "status", "--porcelain", "--untracked-files=all").split("\n").filter((line) => line !== "" && !line.slice(3).startsWith(".pairingbuddy/"));
const commandsOf = (prompt) => blockOf(prompt, "commands").split("\n").map((line) => line.replace(/^node \S+ /, ""));
const UNREAD = { cli_exit_code: 0, cli_output: "the runner said something else" };

// The runner relays pb's reply as the stand-in says: a reply of its own, a throw (the workflow dies), or pb's real one.
function withRunner(repo, act, runner, hookless = undefined) {
  const real = agents(repo, act, undefined, { hookless });
  return async (prompt, opts) => {
    if (opts.agentType !== "pairingbuddy:runner") return real(prompt, opts);
    const reply = runner(commandsOf(prompt));
    if (reply === undefined) return real(prompt, opts);
    return { pb_key: keyInPrompt(prompt), ...reply };
  };
}

// ---------- the build ----------

function buildRepo() {
  const repo = makeRepo({ taskType: "bug_fix" });
  repo.write("src.mjs", "seed\nkeeps older\n");
  git(repo.dir, "add", ".");
  git(repo.dir, "commit", "-q", "-m", "older code");
  repo.outcomes({ byContent: { t0: ["the change"], t1: ["the change"] } });
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, tree: { at: {} }, stages: [{ name: "intake", status: "done", attempt: 1 }, ...ledger.stages], gates: { "G:type": { source: "auto" }, "G:scenarios": { source: "auto" } } }));
  return repo;
}

function stand(repo, hooks = {}) {
  const tries = {};
  const act = (role, key, prompt) => {
    const id = key.split(".")[2];
    const name = `${role} ${id}`;
    tries[name] = (tries[name] ?? 0) + 1;
    const hooked = hooks[role]?.(id, tries[name]);
    if (hooked !== undefined) return hooked;
    if (role === "create-test-placeholders") {
      if (!git(repo.dir, "show", "HEAD:tests/a.mjs").includes("t0")) repo.write("tests/a.mjs", "placeholder t0\nplaceholder t1\n");
      return { commit_subject: "add placeholders", files_changed: ["tests/a.mjs"], tests: [row("t0"), row("t1")] };
    }
    if (role === "implement-tests") {
      repo.write("tests/a.mjs", id === "t0" ? "real t0\nplaceholder t1\n" : "real t0\nreal t1\n");
      return { commit_subject: `cover ${id}`, files_changed: ["tests/a.mjs"] };
    }
    if (role === "implement-code") {
      repo.write("src.mjs", "the change\nkeeps older\n");
      return { commit_subject: `make ${id} pass`, files_changed: ["src.mjs"] };
    }
    if (role === "verify-test-coverage") return { status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 2, test_cases_total: 2, gaps: [] };
    if (role === "lens") return { ambiguity: null, not_checked: null, findings: [] };
    throw new Error(`unexpected agent ${role} ${key}`);
  };
  return { act, tries };
}

// t0's GREEN writes its code and a helper, lists both; its check never gets an answer from pb.
const greenWithHelper = (repo) => ({
  "implement-code": (id) => {
    if (id !== "t0") return undefined;
    repo.write("src.mjs", "the change\n");
    repo.write("helper.mjs", "export const help = 1;\n");
    return { commit_subject: "make t0 pass", files_changed: ["src.mjs", "helper.mjs"] };
  },
});
const isGreenOfT0 = (commands) => commands.some((line) => line.startsWith("checkpoint --step green --from code-tdd.implement-code.t0."));

// The stops the build can still record with edits left in the tree: pb unable to go on (a reply it never gets, a dead
// workflow), and a decision at the build's end. A step whose checks refuse it past its tries no longer stops the build:
// tests/js/step-scenarios.test.mjs routes those. Each: how attempt 1 stops, the code pb records (null: the workflow
// died with none).
const BUILD_STOPS = [
  {
    kind: "a reply from pb the stage can never read",
    code: "step-failed",
    first: (repo) => runScript(STAGE_SCRIPT, { ...stageArgs(1), agent: withRunner(repo, stand(repo, greenWithHelper(repo)).act, (commands) => (isGreenOfT0(commands) ? UNREAD : undefined), (key) => key.startsWith("code-tdd.implement-code.t0.")) }),
  },
  {
    // The session's workflow died after GREEN's agent returned and before its checkpoint: the stage is still active, with
    // no stop, and the GREEN's edits and its return are on disk.
    kind: "a workflow that died mid-step (crash)",
    code: null,
    first: async (repo) => {
      const s = stand(repo);
      for (const [role, key] of [["create-test-placeholders", "code-tdd.create-test-placeholders.-.r1.a1"], ["implement-tests", "code-tdd.implement-tests.t0.r1.a1"]]) {
        repo.artifact(key, s.act(role, key, ""));
        pb(repo, "checkpoint", "--step", role === "implement-tests" ? "red" : "placeholders", "--from", key);
      }
      repo.write("src.mjs", "half a change\n");
      repo.write("helper.mjs", "export const help = 1;\n");
      repo.artifact("code-tdd.implement-code.t0.r1.a1", { commit_subject: "make t0 pass", files_changed: ["src.mjs", "helper.mjs"] });
    },
  },
  {
    // The live state of Task 115d2 (2026-12-07): t1 recorded covered with no commit on record while its file held its
    // placeholder, and the build sent back for a red suite stopped "the same tests still fail".
    kind: "a test recorded covered on its placeholder, and the same tests still failing at the end",
    code: "tests-red",
    first: (repo) => {
      const base = git(repo.dir, "rev-parse", "HEAD");
      repo.write("tests/a.mjs", "real t0\nplaceholder t1\n");
      repo.write("src.mjs", "the change\nkeeps older\n");
      git(repo.dir, "commit", "-q", "-am", "t0 built, t1 at its placeholder");
      const sha = git(repo.dir, "rev-parse", "HEAD");
      repo.artifact("code-tdd.create-test-placeholders.-.r1.a1", { commit_subject: "x", files_changed: [], tests: [row("t0"), row("t1")] });
      const selector = (id) => ({ runner_id: "fake", test_file: "tests/a.mjs", test_function: id });
      updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, commits: [sha], checkpoints: [{ step: "placeholders", key: "code-tdd.create-test-placeholders.-.r1.a1", committed: false, sha: null, base }], tests: { ...ledger.tests, perTest: {
        t0: { selector: selector("t0"), red: { done: true, sha }, green: { done: true, sha } },
        t1: { selector: selector("t1"), covered: { done: true, sha: null, after: null } },
      } }, stop: { reason: "tests-red: the same tests still fail", seq: ledger.seq + 1, code: "tests-red", why: "build test by test: the same tests still fail", detail: "x", options: ["x"] } }));
    },
  },
];

for (const { kind, code, first } of BUILD_STOPS) {
  test(`build: ${kind}, then pb stage fail, then a good attempt finishes clean`, async () => {
    const repo = buildRepo();
    await first(repo);
    const stopped = repo.ledger();
    assert.equal(stopped.stop?.code ?? null, code, `attempt 1 ends as expected: ${JSON.stringify(stopped.stop)} ${JSON.stringify(stopped.stage)}`);

    const failed = pb(repo, "stage", "fail");
    assert.equal(failed.stage, "code-tdd");
    const next = startNamed(repo);
    assert.equal(next.name, "code-tdd");
    assert.deepEqual(status(repo), [], "the next attempt starts from the last commit");

    const again = await runScript(STAGE_SCRIPT, { ...stageArgs(next.attempt), agent: agents(repo, stand(repo).act) });

    const { stop, stages } = repo.ledger();
    assert.equal(stop, null, JSON.stringify(stop));
    assert.equal(again.result.stopReason ?? null, null);
    assert.equal(stages.at(-1).name, "code-tdd");
    assert.equal(stages.at(-1).status, "done");
    assert.deepEqual(status(repo), [], "nothing left uncommitted");
  });
}

// A restart on the same branch with a test already built (live, 3.5-hour task: 7 restarts, each one walking 15 built tests
// RED to GREEN again): pb carries the list it accepted, proves the built test in its one recheck, and builds only the rest.
test("build: a restart after t0 was built carries the list, proves t0 in one recheck, and builds only t1", async () => {
  const repo = buildRepo();
  const s = stand(repo);
  for (const [role, key, step] of [["create-test-placeholders", "code-tdd.create-test-placeholders.-.r1.a1", "placeholders"], ["implement-tests", "code-tdd.implement-tests.t0.r1.a1", "red"], ["implement-code", "code-tdd.implement-code.t0.r1.a1", "green"]]) {
    repo.artifact(key, s.act(role, key, ""));
    pb(repo, "checkpoint", "--step", step, "--from", key);
  }
  pb(repo, "stage", "fail");
  const next = startNamed(repo);
  const state = pb(repo, "tdd", "state");
  assert.deepEqual(state.carry, ["t0", "t1"]);
  assert.equal(state.recheckFirst, true, "the built test is proven before anything else");

  const roles = [];
  const real = agents(repo, s.act);
  const again = await runScript(STAGE_SCRIPT, { ...stageArgs(next.attempt), agent: async (prompt, opts) => {
    roles.push(opts.agentType === "pairingbuddy:runner" ? commandsOf(prompt).join(" && ") : `${opts.agentType.replace("pairingbuddy:", "")} ${keyInPrompt(prompt).split(".")[2]}`);
    return real(prompt, opts);
  } });

  assert.equal(again.result.stopReason ?? null, null, JSON.stringify(repo.ledger().stop));
  assert.ok(!roles.some((role) => role.startsWith("create-test-placeholders")), roles.join("\n"));
  assert.ok(!roles.some((role) => role.endsWith(" t0")), `t0 is not built again: ${roles.join("\n")}`);
  assert.equal(roles.find((role) => role.endsWith(" t1")), "implement-tests t1", "t1 is built, RED first");
  assert.equal(roles.filter((role) => role === "tdd recheck").length, 1, "one batched proof");
  assert.equal(repo.ledger().tests.recheck.passed, true);
});

// ---------- the safety net ----------

// A build that ended green, then the safety net from a green start, as in stage-leaves-no-edits.
async function greenNet() {
  const { repo, act } = await builtThenBroken(() => {
    throw new Error("no mend expected");
  });
  repo.write("tests/fixture.mjs", GOOD);
  git(repo.dir, "commit", "-q", "-am", "fixture back");
  startNamed(repo);
  return { repo, act };
}

const docsWith = (repo, act) => (role, key, prompt) => {
  if (role !== "update-documentation") return act(role, key, prompt);
  repo.write("CHANGELOG.md", "# Changelog\n- the change\n");
  return { ambiguity: "", notes: "", commit_subject: "docs: the change", files_changed: ["CHANGELOG.md"] };
};

const NET_STOPS = [
  {
    kind: "a reply from pb the stage can never read",
    code: "step-failed",
    first: (repo, act) => runScript(SAFETY_NET_SCRIPT, { ...stageArgs(1), agent: withRunner(repo, docsWith(repo, act), (commands) => (commands.at(-1) === "snapshot" ? UNREAD : undefined)) }),
    // Nothing changed since the try is no rerun (shared-node/futile-rerun.mjs): the human's answer is the change.
    human: (repo) => repo.write(".pairingbuddy/human-guidance.json", JSON.stringify({ guidance: [{ text: "the runner is back" }] })),
  },
  {
    kind: "a workflow that died after its docs edit (crash)",
    code: null,
    first: async (repo, act) => {
      // The docs agent edits the tree, and the workflow dies before its return reaches pb, so nothing rides on it.
      const real = withRunner(repo, docsWith(repo, act), () => undefined);
      const agent = async (prompt, opts) => {
        if (opts.agentType !== "pairingbuddy:update-documentation") return real(prompt, opts);
        repo.write("CHANGELOG.md", "# Changelog\n- the change\n");
        throw new Error("the session's workflow died");
      };
      try {
        return await runScript(SAFETY_NET_SCRIPT, { ...stageArgs(1), agent });
      } catch (e) {
        return { result: { crashed: e.message } };
      }
    },
  },
  {
    kind: "a red suite with the send-back already spent",
    code: "tests-red",
    first: async (repo, act) => {
      updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, sentBack: [...(ledger.sentBack ?? []), ...Array.from({ length: STALL_AFTER - 1 }, () => ({ from: "code-safety-net", to: "code-tdd", seq: ledger.seq }))] }));
      repo.write("tests/fixture.mjs", "export const fixture = 'rewritten';\n");
      git(repo.dir, "commit", "-q", "-am", "a later commit broke the fixture");
      return runScript(SAFETY_NET_SCRIPT, { ...stageArgs(1), agent: agents(repo, docsWith(repo, act)) });
    },
    // The stop is the human's: they mend the fixture, as its option says.
    human: (repo) => {
      repo.write("tests/fixture.mjs", GOOD);
      git(repo.dir, "commit", "-q", "-am", "the human mends the fixture");
    },
  },
];

for (const { kind, code, first, human } of NET_STOPS) {
  test(`safety net: ${kind}, then pb stage fail, then a good attempt finishes clean`, async () => {
    const { repo, act } = await greenNet();
    await first(repo, act);
    const stopped = repo.ledger();
    assert.equal(stopped.stop?.code ?? null, code, `attempt 1 ends as expected: ${JSON.stringify(stopped.stop)} ${JSON.stringify(stopped.stage)}`);
    human?.(repo);

    pb(repo, "stage", "fail");
    const next = startNamed(repo);
    assert.equal(next.name, "code-safety-net");
    assert.deepEqual(status(repo), [], "the next attempt starts from the last commit");

    const again = await runScript(SAFETY_NET_SCRIPT, { ...stageArgs(next.attempt), agent: agents(repo, docsWith(repo, act)) });

    const { stop, stages } = repo.ledger();
    assert.equal(stop, null, JSON.stringify(stop));
    assert.equal(again.result.stopReason ?? null, null, JSON.stringify(again.result).slice(0, 300));
    assert.equal(stages.at(-1).name, "code-safety-net");
    assert.equal(stages.at(-1).status, "done");
    assert.deepEqual(status(repo), [], "nothing left uncommitted");
  });
}

// ---------- the safety net's real findings outlast its fixes ----------
// Live, 2026-12-08 (Task 115d2): the safety net found real problems, its fixes were rolled back, the stage finished, and
// G:task-end passed under auto, so the task was ticked done with every problem left in the code. Now G:task-end asks; the
// human's redo reruns the review, and a fix that sticks lets the task end.

const REAL_FINDING = { rule: "R", severity: "high", kind: "fix-here", title: "Totals ignore quantity", claim: "order_total never multiplies by quantity.", where: "src.mjs:1" };

// The stand-ins of a safety-net attempt whose code lens finds REAL_FINDING, upheld by its refuter, and whose course
// checker says `verdict` of every fix.
const realFindingWith = (repo, act, verdict) => (role, key, prompt) => {
  const item = key.split(".")[2];
  if (role === "lens") return { ambiguity: null, not_checked: null, findings: item === "code" ? [REAL_FINDING] : [] };
  if (role === "refuter") return { finding_id: item, verdict: "survives", reason: "the code shows it", not_checked: null };
  if (role === "refactor-code") {
    repo.write("src.mjs", `the change\nfix ${key}\n`);
    return { commit_subject: "fix: count quantity", files_changed: ["src.mjs"], approach: `approach ${key}`, notes: "" };
  }
  if (role === "course-checker") return { finding_id: "code-1", verdict, mistake: verdict === "better" ? "none" : "other", what_went_wrong: verdict === "better" ? "" : "quantity is still ignored" };
  return docsWith(repo, act)(role, key, prompt);
};

// With a human at the session (outside auto) G:task-end asks; under auto with a unit open the problem waits on the unit's
// questions instead (task-end-queues.test.mjs).
test("safety net: real findings its rolled-back fix left make G:task-end ask the human; redo and a fix that sticks end the task", async () => {
  const { repo, act } = await greenNet();
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, policy: { mode: "default", source: "permission_mode" } }));

  const first = await runScript(SAFETY_NET_SCRIPT, { ...stageArgs(1), agent: agents(repo, realFindingWith(repo, act, "wrong-direction")) });

  const left = repo.ledger();
  assert.equal(left.stop, null, `a rejected fix stops no run: ${JSON.stringify(left.stop)} ${JSON.stringify(first.result).slice(0, 300)}`);
  assert.equal(left.stages.at(-1).status, "done", "the stage finishes with the finding left as is");
  assert.equal(left.fixes.rollbacks?.length, 1, "the one fix was rolled back");
  assert.deepEqual(status(repo), [], "the rejected fix was rolled back");
  const asked = pb(repo, "gate", "eval");
  assert.equal(asked.result, "needs-human", `G:task-end asks the human: ${JSON.stringify(asked)}`);
  assert.match(asked.reason, /^the review left 1 real problem unfixed: Totals ignore quantity \(src\.mjs:1\)/);

  // The human answers redo: the safety net runs again, and its rollbacks from attempt 1 do not count against attempt 2.
  updateLedger(ledgerPathOf(repo), (ledger) => reopenStage({ ...ledger, needsHuman: null }, "G:task-end", gatesFor(loadStages(ROOT), ledger.taskType)));
  const next = startNamed(repo);
  assert.deepEqual(next, { name: "code-safety-net", attempt: 2 });
  await runScript(SAFETY_NET_SCRIPT, { ...stageArgs(2), agent: agents(repo, realFindingWith(repo, act, "better")) });

  const fixed = repo.ledger();
  assert.equal(fixed.stop, null, JSON.stringify(fixed.stop));
  assert.equal(fixed.stages.at(-1).status, "done");
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, policy: { mode: "auto", source: "permission_mode" } }));
  const ended = pb(repo, "gate", "eval");
  assert.equal(ended.result, "auto-pass", `the fix stuck, so the task ends: ${JSON.stringify(ended)}`);
  assert.equal(ended.deferred, undefined, "nothing was left to queue");
  assert.deepEqual(status(repo), [], "nothing left uncommitted");
});

// Live, 2026-12-08: a fix that answered two of its group's findings was rolled back whole because the checker found it
// missed a third. A partial fix stands, and the review is not fixed again.
test("safety net: a fix that answered part of its findings is kept, and no second fix runs", async () => {
  const { repo, act } = await greenNet();
  updateLedger(ledgerPathOf(repo), (ledger) => ({ ...ledger, policy: { mode: "auto", source: "permission_mode" } }));
  const second = { ...REAL_FINDING, title: "Totals ignore discounts", claim: "order_total never applies the discount.", where: "src.mjs:2" };
  let checks = 0;
  const stand = (role, key, prompt) => {
    const item = key.split(".")[2];
    if (role === "lens") return { ambiguity: null, not_checked: null, findings: item === "code" ? [REAL_FINDING, second] : [] };
    if (role === "course-checker") {
      checks += 1;
      return checks === 1
        ? { finding_id: "code-2", verdict: "wrong-direction", mistake: "missed-finding", what_went_wrong: "the discount is still not applied" }
        : { finding_id: "code-2", verdict: "better", mistake: "none", what_went_wrong: "" };
    }
    return realFindingWith(repo, act, "better")(role, key, prompt);
  };

  await runScript(SAFETY_NET_SCRIPT, { ...stageArgs(1), agent: agents(repo, stand) });

  const ledger = repo.ledger();
  assert.equal(ledger.stop, null, JSON.stringify(ledger.stop));
  assert.deepEqual(ledger.fixes?.rollbacks ?? [], [], "the partial fix was not rolled back");
  assert.equal(checks, 1, "one fix, checked once");
  assert.equal(git(repo.dir, "log", "--format=%s", "-3").split("\n").filter((subject) => subject.endsWith("count quantity")).length, 1, "the fix commit stands");
});
