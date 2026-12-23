// No stage workflow returns with its stage still active. Live safety net, 2026-12-04: the docs commit was refused for a
// red suite, the runner stopped there, the workflow returned "completed", and pb showed the stage active with no finish,
// no stop and no next, so every restart took the same path. Every built stage, whatever its last step's runner relays,
// ends with pb's finish of the stage, a stop pb holds, or a send-back. A stand-in pb keeps the one fact under test: how
// the stage ended.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { blockOf, runScript, keyInPrompt } from "./harness.mjs";
import { execFileSync } from "./pb-in-process.mjs";

const WORKFLOWS = fileURLToPath(new URL("../../workflows/", import.meta.url));
const STAGES = readdirSync(WORKFLOWS).filter((file) => file.endsWith(".js")).map((file) => file.replace(/\.js$/, "")).sort();
const ARGS = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "set x" } };
const commandsOf = (prompt) => blockOf(prompt, "commands").split("\n").map((line) => line.replace(/^node \S+ /, ""));
const stageOfKey = (prompt) => /^Return pb_key exactly as: ([^.\s]+)\./m.exec(prompt)[1];
const json = (doc) => ({ cli_exit_code: 0, cli_output: JSON.stringify(doc) });
const refusal = (text) => ({ cli_exit_code: 1, cli_output: `pb: ${text}` });

const row = { test_id: "t1", test_case_id: "c", scenario_id: "s", runner_id: "node", test_file: "tests/a.test.mjs", test_function: "t1" };
const SPIKE_UNIT = { id: "u1", question: "q", approach: "a", working_directory: "spike/u1" };

// What every agent but the runner returns: a superset of each role's fields, so any stage gets past its agents.
const workerReturn = (pb_key, agentType) => ({
  pb_key, ambiguity: agentType === "pairingbuddy:lens" ? null : "", notes: "", commit_subject: "x", files_changed: [],
  tests: [row], scenarios: [{ scenario_id: "s", description: "x", test_cases: [{ test_case_id: "c", description: "x" }] }], family: [], family_none_reason: "none",
  findings: [], status: "complete", gaps: [], code_issues: [], test_issues: [], task_type: "new_feature", confidence: "certain",
  unit_id: "u1", summary: "s", code_references: [], recommendation: "r", document: "# Spike\n", finding_map: [{ unit_id: "u1", section: "u1" }],
});

// pb's answer to every command but the last step's: a stage on its happy path. The last step is the one whose last command
// is stage finish; `finish(n)` answers its n-th call. The record says how the stage ended, as pb's ledger would.
function standInPb(finish) {
  const ended = { finished: false, stopped: false, sentBack: false };
  let finishes = 0;
  const agent = async (prompt, { agentType, schema }) => {
    const pb_key = keyInPrompt(prompt);
    if (agentType !== "pairingbuddy:runner") return workerReturn(pb_key, agentType);
    const commands = commandsOf(prompt);
    const stage = stageOfKey(prompt);
    const last = commands.at(-1);
    if (last === "stage finish") {
      finishes += 1;
      const relay = finish(finishes, stage, commands);
      if (relay.cli_exit_code === 0 && /"finished":true/.test(relay.cli_output)) ended.finished = true;
      if (/^pb: the run (?:has )?stopped/m.test(relay.cli_output)) ended.stopped = true;
      return { pb_key, ...relay };
    }
    if (last.startsWith("stage stop ")) {
      ended.stopped = true;
      return { pb_key, ...json({ ok: true, stop: { reason: last.slice("stage stop ".length) } }) };
    }
    if (last === "stage back") return { pb_key, ...(finish.back?.(ended) ?? refusal(`what ${stage} was handed is usable, so there is nothing to send back`)) };
    if (last === "tdd state") return { pb_key, ...json({ ok: true, scenarios: "s.json", tests: null, red: [], green: [], covered: [] }) };
    if (last === "refactor state") return { pb_key, ...json({ ok: true, taskType: "refactoring", scope: "scope.json", steps: [] }) };
    if (last === "spike state") {
      const unit = stage === "code-spike-unit";
      return { pb_key, ...json({ ok: true, taskType: "spike", spike: ".pairingbuddy/run/task/spike.json", units: ["u1"], explored: unit ? [] : ["u1"], next: unit ? SPIKE_UNIT : null, findings: [] }) };
    }
    if (last === "snapshot") return { pb_key, ...json({ ok: true, taskType: "no_lenses", rolledBack: 0, cutPresent: [], suiteRun: true, suiteRed: false, paths: ["CLAUDE.md"] }) };
    if (last === "test --full") return { pb_key, ...json({ ok: true, key: "full", passed: true, standing: "green", runs: [] }) };
    if (last === "pr lint") return { pb_key, ...json({ ok: true, failures: [], bodyHash: "h" }) };
    if (last.startsWith("checkpoint")) return { pb_key, ...json({ ok: true, committed: true }) };
    return { pb_key, ...json({ ok: true }) };
  };
  return { agent, ended };
}

const finishedDoc = (stage) => json({ ok: true, finished: true, stage, attempt: 1, agents: 3, report: ".pairingbuddy/run/task/report.json" });

// How the last step's runner can come back, and how the stage must end then.
const CASES = {
  "pb finished the stage": { finish: (_n, stage) => finishedDoc(stage), ends: "finished" },
  "a refusal pb did not plan for": { finish: () => refusal("unexpected: the ledger moved under the stage"), ends: "stopped" },
  // pb has no record of the call (the runner ran nothing, or came back before pb answered): it runs again.
  "a finish pb never answered, then the finish": { finish: (n, stage) => (n === 1 ? { cli_exit_code: 0, cli_output: "Done. All commands ran." } : finishedDoc(stage)), ends: "finished" },
  "a finish pb never answers": { finish: () => ({ cli_exit_code: 0, cli_output: "Done." }), ends: "stopped" },
  "a run pb has already stopped": { finish: () => refusal("the run has stopped: the commit could not be signed"), ends: "stopped" },
  // pb's finish refuses while a change made during the run is uncommitted that no step listed, and holds the stop itself.
  "a finish pb refused for a change left uncommitted": { finish: () => refusal("the run stopped: build test by test: stray.txt changed during the run, and no step listed it. pb never commits a change no step claimed"), ends: "stopped" },
  "a red suite at the last commit, with no stage to send back to": { finish: () => refusal("the tests failed, so nothing was committed. runner fake failed with exit code 1"), ends: "stopped" },
};

// The cases that run their stage as the real bundler builds it from today's sources, not as the committed bundle.
const FROM_SOURCES = new Set(["design-build: pb finished the stage", "design-build: a refusal pb did not plan for", "design-build: a finish pb never answered, then the finish", "design-build: a finish pb never answers", "design-build: a run pb has already stopped", "design-build: a finish pb refused for a change left uncommitted", "design-build: a red suite at the last commit, with no stage to send back to"]);

// The cases that also say which stop: a red suite pb cannot send back is tests-red, not just any stop.
const STOPS_AS = new Map([["design-build: a red suite at the last commit, with no stage to send back to", "tests-red"]]);

// The stage built in a temp root that links only what it inlines, so nothing in the repo is written.
function builtFromSources(t, stage) {
  const repo = fileURLToPath(new URL("../../", import.meta.url));
  const root = mkdtempSync(join(tmpdir(), "pb-stage-end-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "workflows-src", "stages"), { recursive: true });
  mkdirSync(join(root, "contracts"));
  const linked = ["shared-node", "contracts/schemas", "workflows-src/shared", `workflows-src/stages/${stage}.mjs`];
  for (const path of linked) symlinkSync(join(repo, path), join(root, path));
  execFileSync(process.execPath, [join(repo, "scripts", "build-workflows.mjs"), "--root", root, "--src", join(root, "workflows-src"), "--out", join(root, "out")]);
  return join(root, "out", `${stage}.js`);
}

for (const name of STAGES) {
  for (const [label, { finish, ends }] of Object.entries(CASES)) {
    test(`${name}: ${label} ends the stage ${ends}, never active`, async (t) => {
      const { agent, ended } = standInPb(finish);
      const script = FROM_SOURCES.has(`${name}: ${label}`) ? builtFromSources(t, name) : fileURLToPath(new URL(`${name}.js`, `file://${WORKFLOWS}`));
      const { result } = await runScript(script, { args: ARGS, agent, pbFinish: false });

      assert.equal(result.started, true, JSON.stringify(result).slice(0, 300));
      assert.ok(ended.finished || ended.stopped || ended.sentBack, `pb holds a finish, a stop or a send-back: ${JSON.stringify(ended)}`);
      assert.equal(ended[ends], true, `ends ${ends}: ${JSON.stringify(ended)} ${JSON.stringify(result.stopReason)}`);
      if (ends === "finished") assert.equal(result.stopReason ?? null, null, "a finished stage reports no stop");
      else assert.notEqual(result.stopReason ?? null, null, "a stopped stage says why");
      if (STOPS_AS.has(`${name}: ${label}`)) assert.equal(result.stopReason, STOPS_AS.get(`${name}: ${label}`), "a stopped stage says which stop");
    });
  }

  // pb hands a stage its args at its start (stage-steps.mjs pbStart), so a start with none is a start with {}.
  test(`${name}: a start with no args at all runs as a start with empty args`, async () => {
    const { agent, ended } = standInPb((_n, stage) => finishedDoc(stage));
    const { result } = await runScript(fileURLToPath(new URL(`${name}.js`, `file://${WORKFLOWS}`)), { agent, pbFinish: false, pbArgs: ARGS });

    assert.equal(result.started, true, JSON.stringify(result).slice(0, 300));
    assert.equal(ended.finished, true);
  });

  test(`${name}: a finish pb never answers stops as step-failed; a refusal pb did not plan for, as step-failed`, async () => {
    for (const [finish, stop] of [[() => ({ cli_exit_code: 0, cli_output: "Done." }), "step-failed"], [() => refusal("unexpected: the ledger moved under the stage"), "step-failed"]]) {
      const { agent } = standInPb(finish);
      const { result } = await runScript(fileURLToPath(new URL(`${name}.js`, `file://${WORKFLOWS}`)), { args: ARGS, agent, pbFinish: false });
      if (name === "code-config" && stop === "step-failed") continue;
      assert.equal(result.stopReason, stop, JSON.stringify(result).slice(0, 300));
    }
  });

  test(`${name}: a red suite at the end whose send-back pb never answers stops as step-failed, not tests-red`, async () => {
    const finish = () => refusal("the tests failed, so nothing was committed. runner fake failed with exit code 1");
    finish.back = () => ({ cli_exit_code: 0, cli_output: "Sent back." });
    const { agent } = standInPb(finish);
    const { result } = await runScript(fileURLToPath(new URL(`${name}.js`, `file://${WORKFLOWS}`)), { args: ARGS, agent, pbFinish: false });
    if (name === "code-config") return;
    assert.equal(result.stopReason, "step-failed", JSON.stringify(result).slice(0, 300));
  });

  test(`${name}: a red suite at the last commit sends the run back when pb finds the build left it red`, async () => {
    const finish = () => refusal("the tests failed, so nothing was committed. runner fake failed with exit code 1");
    finish.back = (ended) => {
      ended.sentBack = true;
      return json({ ok: true, from: name, to: "code-tdd", problem: "the full suite fails before the first fix (1 run failed), so the build left a test failing", nextAttempt: 2 });
    };
    const { agent, ended } = standInPb(finish);
    const { result } = await runScript(fileURLToPath(new URL(`${name}.js`, `file://${WORKFLOWS}`)), { args: ARGS, agent, pbFinish: false });

    if (name === "code-config") {
      // A refused config commit is the agent's own miss: a new agent tries, and the step's stop ends it.
      assert.ok(ended.stopped || ended.sentBack, JSON.stringify(ended));
      return;
    }
    assert.equal(ended.sentBack, true, JSON.stringify({ ended, stopReason: result.stopReason }));
    assert.equal(result.sentBack, "code-tdd");
    assert.equal(result.stopReason ?? null, null);
  });
}

// The structural half: every place a stage runs its finish is settled by the one end that checks it: endStage, or
// settleEnd over the relay the finish came back in.
test("every stage source settles each stage finish it runs through endStage or settleEnd", () => {
  const dir = fileURLToPath(new URL("../../workflows-src/stages/", import.meta.url));
  for (const file of readdirSync(dir)) {
    const source = readFileSync(`${dir}${file}`, "utf8");
    source.split("\n").forEach((line, i) => {
      if (!line.includes("'stage finish'") || line.trim().startsWith("//")) return;
      if (/endStage\(|settleEnd\(/.test(line)) return;
      const assigned = /(?:const|let)?\s*(\w+) = (?:await runCommands|await runStep|suiteMissing)/.exec(line)?.[1];
      const settledLater = assigned !== undefined && (new RegExp(`settleEnd\\(stage, ${assigned}\\b`).test(source) || new RegExp(`endStage\\(stage, ${assigned}\\b`).test(source));
      // The build's finish loop: its last relay is what settleEnd gets.
      const buildLoop = assigned === "finish" && source.includes("settleEnd(stage, await finishStage(");
      assert.ok(settledLater || buildLoop, `${file}:${i + 1} runs stage finish that nothing settles: ${line.trim()}`);
    });
  }
});
