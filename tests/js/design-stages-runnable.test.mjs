import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { gateQuestion } from "../../shared-node/gates.mjs";
import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { graphFor, loadStages } from "../../shared-node/stages.mjs";
import { assertAllowed, fixture, runGate } from "./gate-harness.mjs";
import { keyInPrompt, runScript } from "./harness.mjs";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";
import { recordedAnswer, runTap } from "./tap-fixture.mjs";
import { stageCall } from "./workflow-fixture.mjs";

const PLUGIN_ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const PB_USAGE_EXIT = 2;

// The words after `node <pb.mjs>` of every command a stage hands its runner when the design agent returns a valid result.
async function stageCommands(stage) {
  const agent = async (prompt, opts) =>
    opts.agentType === "pairingbuddy:runner"
      ? { pb_key: keyInPrompt(prompt), cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, finished: true, committed: true }) }
      : { pb_key: keyInPrompt(prompt), ambiguity: "", notes: "", commit_subject: "design: explore", files_changed: [] };
  const args = { attempt: 1, pluginRoot: PLUGIN_ROOT, task: { description: "design a booking app" } };

  const { calls } = await runScript(join(PLUGIN_ROOT, "workflows", `${stage}.js`), { args, agent });

  return calls
    .filter(({ opts }) => opts.agentType === "pairingbuddy:runner")
    .flatMap(({ prompt }) => prompt.split("<commands>\n")[1].split("\n</commands>")[0].split("\n"))
    .map((line) => line.slice(line.indexOf("pb.mjs") + "pb.mjs".length).replace(/^'/, "").trim());
}

test("design stage commands for a valid return are all commands pb accepts", async (t) => {
  const repo = mkdtempSync(join(tmpdir(), "pb-design-commands-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q"], { cwd: repo });
  const refusedAsUsage = [];

  for (const stage of ["design-domain", "design-build", "design-gallery"]) {
    const commands = await stageCommands(stage);
    assert.notEqual(commands.length, 0, `${stage} gives pb at least one command`);
    for (const words of commands) {
      const run = spawnSync(process.execPath, [join(PLUGIN_ROOT, "cli", "pb.mjs"), ...words.split(" ")], { cwd: repo, encoding: "utf8" });
      // Any other refusal is about the state of this empty repo, not about the command itself.
      if (run.status === PB_USAGE_EXIT) refusedAsUsage.push(`${stage}: ${words}`);
    }
  }

  assert.deepEqual(refusedAsUsage, [], "pb refuses none of the stages' commands as a usage error");
});

test("the run designing-ux opens lets design-domain design-build and design-gallery start under the gate", async (t) => {
  const skill = readFileSync(join(PLUGIN_ROOT, "skills", "designing-ux", "SKILL.md"), "utf8");
  const kind = /\brun open --kind ([a-z][a-z-]*)/.exec(skill)?.[1];
  assert.ok(kind, "SKILL.md tells the session to open a run with pb run open --kind <kind>");
  const repo = mkdtempSync(join(tmpdir(), "pb-design-run-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo });
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "start");
  git("checkout", "-q", "-b", "design/booking");
  const task = { description: "design a booking app" };
  mkdirSync(join(repo, ".pairingbuddy"));
  writeFileSync(join(repo, ".pairingbuddy", "task.json"), JSON.stringify(task));
  const stages = ["design-domain", "design-build", "design-gallery"];
  const ledgerPath = join(repo, ".pairingbuddy", "run", "task", "ledger.json");

  const opened = spawnSync(process.execPath, [join(PLUGIN_ROOT, "cli", "pb.mjs"), "run", "open", "--kind", kind], { cwd: repo, encoding: "utf8" });

  assert.equal(opened.status, 0, `pb opens a ${kind} run: ${opened.stdout}${opened.stderr}`);
  assert.deepEqual(graphFor(loadStages(PLUGIN_ROOT), readLedger(ledgerPath).taskType).stages, stages, "the run's stages are the design stages in order");
  for (const stage of stages) {
    const gate = await runGate(stageCall(repo, stage, { pluginRoot: PLUGIN_ROOT, attempt: 1, task }));

    assertAllowed(gate);
    const ledger = readLedger(ledgerPath);
    assert.deepEqual([ledger.stage.name, ledger.stage.status], [stage, "active"], `the gate marks ${stage} as started`);
    // Stands in for the stage's own run and its pb stage finish.
    writeLedger(ledgerPath, {
      ...ledger,
      stage: { ...ledger.stage, status: "done", runId: `wf_${stage}` },
      stages: [...ledger.stages.filter(({ name }) => name !== stage), { name: stage, status: "done" }],
    });
  }
});

const SKILL_RUN_AGENTS = ["design-ux-architect", "design-ux-token-generator", "design-ux-validator", "design-ux-critic"];
// The design agents only a stage runs.
const STAGE_RUN_AGENTS = ["design-ux-explorer", "design-ux-visual-builder", "design-ux-gallery-generator"];

// A fresh repo with a design run open and no stage started yet; returns the repo's path.
function openDesignRun(t) {
  const repo = mkdtempSync(join(tmpdir(), "pb-design-gate-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo });
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "start");
  git("checkout", "-q", "-b", "design/booking");
  mkdirSync(join(repo, ".pairingbuddy"));
  writeFileSync(join(repo, ".pairingbuddy", "task.json"), JSON.stringify({ description: "design a booking app" }));
  const opened = spawnSync(process.execPath, [join(PLUGIN_ROOT, "cli", "pb.mjs"), "run", "open", "--kind", "design"], { cwd: repo, encoding: "utf8" });
  assert.equal(opened.status, 0, `pb opens a design run: ${opened.stdout}${opened.stderr}`);
  return repo;
}

// The main session's own Agent call: the payload carries no agent_id.
const mainAgentCall = (cwd, agent) => ({
  ...fixture("pretooluse-workflow.json"),
  cwd,
  tool_name: "Agent",
  tool_input: { subagent_type: `pairingbuddy:${agent}`, description: "design step", prompt: "do it" },
});

test("in a design run the gate lets a finished design stage start again at its next attempt", async (t) => {
  const repo = openDesignRun(t);
  const ledgerPath = join(repo, ".pairingbuddy", "run", "task", "ledger.json");
  const task = { description: "design a booking app" };
  const start = (stage, attempt) => runGate(stageCall(repo, stage, { pluginRoot: PLUGIN_ROOT, attempt, task }));
  // Stands in for the stage's own run and its pb stage finish.
  const finish = (stage) => {
    const ledger = readLedger(ledgerPath);
    writeLedger(ledgerPath, {
      ...ledger,
      stage: { ...ledger.stage, status: "done", runId: `wf_${stage}_${ledger.stage.attempt}` },
      stages: [...ledger.stages.filter(({ name }) => name !== stage), { name: stage, status: "done", attempt: ledger.stage.attempt }],
    });
  };

  for (const stage of ["design-domain", "design-build", "design-gallery"]) {
    assertAllowed(await start(stage, 1));
    finish(stage);

    const again = await start(stage, 2);

    assertAllowed(again);
    const { name, status, attempt } = readLedger(ledgerPath).stage;
    assert.deepEqual([name, status, attempt], [stage, "active", 2], `the gate marks ${stage} as started again`);
    finish(stage);
  }
});

test("in an open design run with no stage active the gate allows only the agents the skill runs itself and denies the stage-run agents, and denies the skill's agents during a stage or in other runs", async (t) => {
  const design = openDesignRun(t);
  const other = openDesignRun(t);
  // Stands in for a run of another kind: the same ledger, holding a coding task type.
  const otherLedger = join(other, ".pairingbuddy", "run", "task", "ledger.json");
  writeLedger(otherLedger, { ...readLedger(otherLedger), taskType: "new_feature" });
  const assertAllDenied = async (repo, where, agents = SKILL_RUN_AGENTS) => {
    for (const agent of agents) {
      const gate = await runGate(mainAgentCall(repo, agent));

      const decision = gate.stdout === "" ? "allow" : JSON.parse(gate.stdout).hookSpecificOutput.permissionDecision;
      assert.equal(decision, "deny", `${agent} is denied ${where}`);
    }
  };

  for (const agent of SKILL_RUN_AGENTS) assertAllowed(await runGate(mainAgentCall(design, agent)));
  await assertAllDenied(design, "in a design run with no stage active", STAGE_RUN_AGENTS);
  await assertAllDenied(other, "in a new-feature run");
  assertAllowed(await runGate(stageCall(design, "design-domain", { pluginRoot: PLUGIN_ROOT, attempt: 1, task: { description: "design a booking app" } })));
  await assertAllDenied(design, "while a design stage is running");
});

test("in a design run the gate lets a finished design-domain or design-build stage start again after a later stage is done", async (t) => {
  const repo = openDesignRun(t);
  const ledgerPath = join(repo, ".pairingbuddy", "run", "task", "ledger.json");
  const task = { description: "design a booking app" };
  const start = (stage, attempt) => runGate(stageCall(repo, stage, { pluginRoot: PLUGIN_ROOT, attempt, task }));
  // Stands in for the stage's own run and its pb stage finish.
  const finish = (stage) => {
    const ledger = readLedger(ledgerPath);
    writeLedger(ledgerPath, {
      ...ledger,
      stage: { ...ledger.stage, status: "done", runId: `wf_${stage}_${ledger.stage.attempt}` },
      stages: [...ledger.stages.filter(({ name }) => name !== stage), { name: stage, status: "done", attempt: ledger.stage.attempt }],
    });
  };
  for (const stage of ["design-domain", "design-build", "design-gallery"]) {
    assertAllowed(await start(stage, 1));
    finish(stage);
  }

  for (const stage of ["design-domain", "design-build"]) {
    const again = await start(stage, 2);

    assertAllowed(again);
    const { name, status, attempt } = readLedger(ledgerPath).stage;
    assert.deepEqual([name, status, attempt], [stage, "active", 2], `the gate marks ${stage} as started again after design-gallery is done`);
    finish(stage);
  }
});

test("in a design run the gate lets a second exploration run all three design stages after the first finished them", async (t) => {
  const repo = openDesignRun(t);
  const ledgerPath = join(repo, ".pairingbuddy", "run", "task", "ledger.json");
  const task = { description: "design a booking app" };
  // One exploration's three stages, each started and then finished, standing in for its run and its pb stage finish.
  const explore = async (name, attempt) => {
    for (const stage of ["design-domain", "design-build", "design-gallery"]) {
      assertAllowed(await runGate(stageCall(repo, stage, { pluginRoot: PLUGIN_ROOT, attempt, task, name })));
      const ledger = readLedger(ledgerPath);
      assert.deepEqual([ledger.stage.name, ledger.stage.status, ledger.stage.attempt], [stage, "active", attempt], `the gate marks ${stage} as started for ${name}`);
      writeLedger(ledgerPath, {
        ...ledger,
        stage: { ...ledger.stage, status: "done", runId: `wf_${stage}_${attempt}` },
        stages: [...ledger.stages.filter((entry) => entry.name !== stage), { name: stage, status: "done", attempt }],
      });
    }
  };
  await explore("horizon", 1);

  await explore("aurora", 2);
});

test("in a design run the gate lets design-build start again for a named exploration after a redo at G:iterate", async (t) => {
  const repo = openDesignRun(t);
  const ledgerPath = join(repo, ".pairingbuddy", "run", "task", "ledger.json");
  const task = { description: "design a booking app" };
  const start = (stage, attempt) => runGate(stageCall(repo, stage, { pluginRoot: PLUGIN_ROOT, attempt, task, name: "calm" }));
  for (const stage of ["design-domain", "design-build", "design-gallery"]) {
    assertAllowed(await start(stage, 1));
    const ledger = readLedger(ledgerPath);
    // Stands in for the stage's own run and its pb stage finish.
    writeLedger(ledgerPath, {
      ...ledger,
      stage: { ...ledger.stage, status: "done", runId: `wf_${stage}` },
      stages: [...ledger.stages.filter(({ name }) => name !== stage), { name: stage, status: "done", attempt: 1 }],
    });
  }
  const question = gateQuestion("G:iterate", { taskType: "design" });
  writeLedger(ledgerPath, { ...readLedger(ledgerPath), needsHuman: { gate: "G:iterate", reason: "it is a decide gate, which always asks", seq: 0, question } });
  runTap({ dir: repo }, recordedAnswer({ dir: repo }, question, "redo"));
  assert.equal(readLedger(ledgerPath).needsHuman, null, "the tap recorded the redo answer at G:iterate");

  const again = await start("design-build", 2);

  assertAllowed(again);
  const { name, status, attempt } = readLedger(ledgerPath).stage;
  assert.deepEqual([name, status, attempt], ["design-build", "active", 2], "the gate marks design-build as started again after the redo");
});
