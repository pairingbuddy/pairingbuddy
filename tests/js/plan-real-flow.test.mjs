// Scenario: the real plan flow (re-plan, G:plan-done, S7) is wired through the production helpers, not only the pure rules.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { keyInPrompt, runScript } from "./harness.mjs";

const GO = "go plan and then execute";
const stagePath = fileURLToPath(new URL("../../workflows/plan.js", import.meta.url));
const OLD_PLAN = "## Tasks\n\n- [x] **Task 1: Done work**\n  - Files: a.mjs\n\n- [ ] **Task 2: Open work**\n  - Files: b.mjs\n";
const NEW_PLAN = "## Tasks\n\n- [ ] **Task 1: Done work, reworded**\n  - Files: z.mjs\n\n- [ ] **Task 2: Open work, replanned**\n  - Files: c.mjs\n";

// Runs the built plan stage with stand-in agents: the node agents answer quietly, the plan-file read returns `replanned`.
async function runPlan(args, replanned = NEW_PLAN, path = stagePath) {
  const agent = async (prompt, opts) => (opts.agentType === undefined && opts.schema
    ? { plan_text: replanned }
    : { pb_key: keyInPrompt(prompt), cli_exit_code: 0, cli_output: "" });
  // As live: the session relays the plan's choices, maybe with a stale attempt and root; pb hands only its own args.
  const relayed = { attempt: 7, planId: "p1", pluginRoot: "/elsewhere", ...args };
  const pbArgs = { attempt: 1, pluginRoot: "/pl", task: { description: "plan it" } };
  const run = await runScript(path, { args: relayed, pbArgs, agent });
  const nodeCalls = run.calls.filter(({ opts }) => opts.agentType !== undefined && opts.agentType !== "pairingbuddy:runner");
  const finishes = run.calls.filter(({ prompt }) => /stage finish/.test(prompt));
  return { ...run, nodeCalls, finishes };
}

test("a plan stage started with no planId stops before any plan agent runs", async () => {
  for (const args of [{ planId: undefined }, { planId: "", replan: true, planText: OLD_PLAN }]) {
    const run = await runPlan(args);

    assert.equal(run.nodeCalls.length, 0, "no plan agent runs");
    assert.ok(!run.calls.some(({ prompt }) => /plans\/undefined|plan_id: /.test(prompt)), "nothing is asked about a plan with no id");
    assert.equal(run.finishes.length, 0, "the stage does not finish");
    assert.ok(run.calls.some(({ prompt }) => /stage stop step-failed/.test(prompt)), "pb holds the stop");
    assert.equal(run.result.stopReason, "step-failed");
    assert.match(run.result.reason, /planId/, "the return says what to pass");
  }
});

test("a re-plan started with no planText stops before any plan agent runs", async () => {
  const run = await runPlan({ replan: true, planText: undefined });

  assert.equal(run.nodeCalls.length, 0, "no plan agent rewrites the plan");
  assert.equal(run.result.stopReason, "step-failed");
  assert.equal(run.result.plan, undefined, "no plan text is returned to be written");
  assert.match(run.result.reason, /planText: <the old plan text>/, "the return says what to pass");
});

// Builds the plan stage alone from workflows-src into a throwaway folder, so the run below checks the source as it
// stands. The throwaway root has no contracts/stages.json, so the build writes nothing into the repo.
function buildPlanStage(dir) {
  const repo = fileURLToPath(new URL("../..", import.meta.url));
  mkdirSync(join(dir, "contracts"));
  mkdirSync(join(dir, "src", "stages"), { recursive: true });
  symlinkSync(join(repo, "shared-node"), join(dir, "shared-node"));
  symlinkSync(join(repo, "contracts", "schemas"), join(dir, "contracts", "schemas"));
  symlinkSync(join(repo, "workflows-src", "shared"), join(dir, "src", "shared"));
  symlinkSync(join(repo, "workflows-src", "stages", "plan.mjs"), join(dir, "src", "stages", "plan.mjs"));
  execFileSync(process.execPath, [join(repo, "scripts", "build-workflows.mjs"), "--root", dir, "--src", join(dir, "src"), "--out", join(dir, "workflows")]);
  return join(dir, "workflows", "plan.js");
}

test("edge-1-no-plan-id-stop-names-plan-id-before-any-agent", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "plan-no-id-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const built = buildPlanStage(dir);

  const run = await runPlan({ planId: undefined }, NEW_PLAN, built);

  assert.equal(run.nodeCalls.length, 0, "no plan agent runs");
  assert.equal(run.result.stopReason, "step-failed");
  assert.match(run.result.reason, /planId: <the plan id>/, "the return says what to pass");
});

test("edge-1-replan-path-calls-merge-helpers", async () => {
  const { readFile } = await import("node:fs/promises");
  const skill = await readFile(new URL("../../skills/planning/SKILL.md", import.meta.url), "utf8");
  const start = skill.indexOf('elif choice == "re-plan":');
  const end = skill.indexOf("# else: fall through to fresh plan");
  assert.ok(start >= 0 && end > start, "the re-plan branch is in the planning skill workflow");
  const branch = skill.slice(start, end);

  for (const helper of ["replanInput", "replanStages", "mergeReplan"]) {
    assert.ok(branch.includes(helper), `the re-plan branch calls ${helper}`);
  }
});

test("edge-2-plan-stage-reaches-plan-done-and-records-plan-go", async () => {
  const { loadStages } = await import("../../shared-node/stages.mjs");
  const contract = loadStages(fileURLToPath(new URL("../..", import.meta.url)));
  const nodes = contract.taskTypes.plan.nodes;
  const stageNodes = nodes.filter((node) => !node.gate).map((node) => node.name);
  const gateNodes = nodes.filter((node) => node.gate);
  assert.equal(gateNodes.length, 1, "the contract's plan task type ends in one gate node");
  assert.equal(gateNodes[0].name, "plan-done", "the contract's gate node is plan-done");

  const fresh = await runPlan({});
  const answered = await runPlan({ answer: GO });

  assert.deepEqual(fresh.phases.slice(0, stageNodes.length), stageNodes, "the plan stage runs the contract's non-gate nodes, in the contract's order");
  assert.equal(fresh.result.gate, gateNodes[0].gate, "the plan stage reaches G:plan-done");
  assert.equal(fresh.result.planGo, null, "with no human answer no planGo is recorded");
  assert.deepEqual(answered.result.planGo, { source: "human", answer: GO }, "the explicit go answer is recorded as planGo from the human");
});

test("edge-3-s7-smoke-entry-runs-tiny-plan-within-cap", async () => {
  const { readFile } = await import("node:fs/promises");
  const s7 = await import("../smoke/s7.mjs").catch(() => null);
  const claudeRun = await import("../smoke/claude-run.mjs").catch(() => null);
  assert.ok(s7 && claudeRun, "tests/smoke/s7.mjs and tests/smoke/claude-run.mjs load");
  const entry = await readFile(new URL("../smoke/s7.mjs", import.meta.url), "utf8");
  const plan = s7.SAMPLE_PLAN;

  const cap = s7.parseOptions([]).budgetUsd;
  const command = claudeRun.claudeCommand("/pairingbuddy:plan", cap);

  assert.equal(command[command.indexOf("--max-budget-usd") + 1], "6", "the smoke entry runs claude with --max-budget-usd 6");
  assert.match(plan, /^- \[x\] \*\*Task 1/m, "the tiny plan fixture has a checked task");
  assert.match(plan, /^- \[ \] \*\*Task 2/m, "the tiny plan fixture has an unchecked task");
  assert.ok(entry.includes("runClaude(") && entry.includes("readLedgerOrNull(repo)"), "the entry runs claude and reads the ledger it leaves");
  for (const check of ["assertOrder(", "assertCheckedBytes(", "assertWithinCap("]) {
    assert.ok(entry.includes(`${check}ledgerOfSnapshots`) || entry.includes(`${check}SAMPLE_PLAN`) || entry.includes(`${check}Number(budget.spent`), `the live run calls ${check}`);
  }
  assert.ok(entry.includes("budget.spent"), "the entry reads the run's cost");
});

test("edge-4-real-replan-flow-reads-sections-and-merges", async () => {
  const run = await runPlan({ replan: true, planText: OLD_PLAN });

  assert.deepEqual(run.phases.slice(0, 4), ["plan-architecture", "decompose-tracer-bullets", "sequence-tasks", "plan-check"], "a re-plan runs from plan-architecture onward");
  for (const { prompt } of run.nodeCalls) {
    assert.ok(prompt.includes("Re-plan input"), "each node gets the re-plan input");
    assert.ok(prompt.includes("Task 2: Open work") && !prompt.includes("Done work"), "the re-plan input carries the unchecked task and not the checked one");
    assert.ok(prompt.includes("## Tasks"), "the re-plan input carries the plan's sections");
  }
  assert.ok(run.result.plan.includes("- [x] **Task 1: Done work**\n  - Files: a.mjs"), "the checked task comes back byte for byte");
  assert.ok(run.result.plan.includes("Task 2: Open work, replanned") && !run.result.plan.includes("reworded"), "only the unchecked task is rewritten");
});

test("edge-5-plan-go-recorded-only-from-human-answer", async () => {
  const { mkdtemp, mkdir, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { baseLedger } = await import("./ledger-fixture.mjs");
  const { askReason, fileHash } = await import("../../shared-node/gates.mjs");
  const { loadStages } = await import("../../shared-node/stages.mjs");
  const contract = loadStages(fileURLToPath(new URL("../..", import.meta.url)));

  for (const answer of ["go", "Go plan and then execute", `${GO} `, "approve", undefined]) {
    const run = await runPlan({ answer });
    assert.equal(run.result.planGo, null, `the answer ${JSON.stringify(answer)} records no planGo`);
  }
  assert.deepEqual((await runPlan({ answer: GO })).result.planGo, { source: "human", answer: GO }, "only the exact go answer records planGo, from the human");

  const root = await mkdtemp(join(tmpdir(), "plan-go-"));
  await mkdir(join(root, ".pairingbuddy", "run", "task"), { recursive: true });
  await writeFile(join(root, ".pairingbuddy", "test-config.json"), "{}\n");
  const ledger = {
    ...baseLedger(),
    taskType: "bug_fix",
    configHash: fileHash(join(root, ".pairingbuddy", "test-config.json")),
    policy: { mode: "auto", source: "constant" },
  };
  const gate = { name: "G:plan-done", class: "continue" };

  const honoured = askReason(contract, { ...ledger, planGo: { source: "human", answer: "go plan and then execute" } }, gate, root);
  const otherHumanAnswer = askReason(contract, { ...ledger, planGo: { source: "human", answer: "go" } }, gate, root);
  const notHuman = askReason(contract, { ...ledger, planGo: { source: "inferred", answer: "go plan and then execute" } }, gate, root);

  assert.equal(honoured, null, "the explicit human go is honoured");
  assert.equal(typeof otherHumanAnswer, "string", "a human-sourced planGo with another answer is not honoured");
  assert.equal(typeof notHuman, "string", "a planGo that did not come from the human is not honoured");
});

test("edge-3-gap-s7-smoke-entry-runs-tiny-plan", async () => {
  const s7 = await import("../smoke/s7.mjs");
  const stageNames = ["plan-architecture", "decompose-tracer-bullets", "sequence-tasks", "plan-check", "plan-done"];
  const snapshots = [
    ...stageNames.flatMap((name) => [{ kind: "plan", stage: { name } }, { kind: "plan", stage: { name } }]),
    { kind: "code", stage: { name: "ignored-code-stage" } },
    { kind: "plan", stage: { name: "plan-done" }, needsHuman: { gate: "G:plan-done" } },
    { kind: "plan", stage: { name: "plan-done" }, needsHuman: { gate: "G:plan-done" } },
  ];
  const ledger = s7.ledgerOfSnapshots(snapshots);
  const swapped = s7.ledgerOfSnapshots([...snapshots.slice(2, 4), ...snapshots.slice(0, 2), ...snapshots.slice(4)]);
  const brokenCheckedTask = s7.SAMPLE_PLAN.replace("Fix apply_discount(100, 10) to return 90.", "Changed.");
  const replanned = s7.SAMPLE_PLAN.replace("Add line_total(price, quantity) to discount.py.", "Add line_total with a test.");

  const { default: contract } = await import("../../shared-node/stages-contract.mjs");
  const planNodes = contract.taskTypes.plan.nodes;
  const contractSnapshots = planNodes.map((node) =>
    node.gate
      ? { kind: "plan", stage: { name: node.name }, needsHuman: { gate: node.gate } }
      : { kind: "plan", stage: { name: node.name } },
  );
  const contractLedger = s7.ledgerOfSnapshots(contractSnapshots);

  assert.deepEqual(contractLedger.stages.map((stage) => stage.name), stageNames, "the contract's plan nodes run in the order S7 expects");
  assert.doesNotThrow(() => s7.assertOrder(contractLedger), "the order the production contract defines for a plan passes S7's check");
  assert.deepEqual(ledger.stages.map((stage) => stage.name), stageNames, "each plan stage is listed once, in first-seen order, ignoring other kinds");
  assert.deepEqual(ledger.gates, ["G:plan-done"], "the gate the human was asked is listed once");
  assert.doesNotThrow(() => s7.assertOrder(ledger), "the planning order ending in G:plan-done passes");
  assert.throws(() => s7.assertOrder(swapped), /S7: stage .* is out of order/, "an out-of-order stage fails");
  assert.doesNotThrow(() => s7.assertCheckedBytes(s7.SAMPLE_PLAN, replanned), "rewriting only the unchecked task passes");
  assert.throws(() => s7.assertCheckedBytes(s7.SAMPLE_PLAN, brokenCheckedTask), /S7: checked Task 1 changed/, "a changed checked task fails");
  assert.doesNotThrow(() => s7.assertWithinCap(5.99), "a run under the cap passes");
  assert.throws(() => s7.assertWithinCap(6.01), /over the \$6 cap/, "a run over $6 fails");
  assert.equal(s7.parseOptions(["--budget-usd", "50"]).budgetUsd, 6, "the cap cannot be raised above $6");
});

test("edge-5-gap-plan-go-honoured-only-from-human", async () => {
  const { mkdtemp, mkdir, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const { baseLedger } = await import("./ledger-fixture.mjs");
  const { askReason, fileHash } = await import("../../shared-node/gates.mjs");
  const { loadStages } = await import("../../shared-node/stages.mjs");
  const contract = loadStages(fileURLToPath(new URL("../..", import.meta.url)));

  const root = await mkdtemp(join(tmpdir(), "plan-go-gap-"));
  await mkdir(join(root, ".pairingbuddy", "run", "task"), { recursive: true });
  await writeFile(join(root, ".pairingbuddy", "test-config.json"), "{}\n");
  const ledger = {
    ...baseLedger(),
    taskType: "bug_fix",
    configHash: fileHash(join(root, ".pairingbuddy", "test-config.json")),
    policy: { mode: "auto", source: "constant" },
  };
  const gate = { name: "G:plan-done", class: "continue" };
  const reasonFor = (planGo) => askReason(contract, { ...ledger, planGo }, gate, root);

  assert.equal(reasonFor({ source: "human", answer: "go plan and then execute" }), null, "the exact human answer is honoured");
  for (const answer of ["Go plan and then execute", "go plan and then execute ", " go plan and then execute", "go plan and execute", "", undefined]) {
    assert.equal(typeof reasonFor({ source: "human", answer }), "string", `a human planGo with answer ${JSON.stringify(answer)} is not honoured`);
  }
  for (const planGo of [undefined, null, {}, { answer: "go plan and then execute" }, { source: "pb", answer: "go plan and then execute" }]) {
    assert.equal(typeof reasonFor(planGo), "string", `planGo ${JSON.stringify(planGo)} is not honoured`);
  }
});

test("edge-6-sequence-tasks-merged-and-plan-check-course-checker", async () => {
  const { readFile } = await import("node:fs/promises");
  const skill = await readFile(new URL("../../skills/planning/SKILL.md", import.meta.url), "utf8");

  const run = await runPlan({ replan: true, planText: OLD_PLAN });
  const read = run.calls.find(({ opts }) => opts.agentType === undefined && opts.schema);
  const planCheck = run.nodeCalls.at(-1);

  assert.ok(read.prompt.includes(".pairingbuddy/plans/p1/plan-config.json"), "the re-planned text is read from the plan file named by the plan config, not from sequence-tasks' return");
  assert.ok(run.result.plan.includes("Task 2: Open work, replanned"), "the text read from the plan file is the one merged into the old plan");
  assert.equal(planCheck.opts.agentType, "pairingbuddy:course-checker", "plan-check runs as a real course-checker agent");
  for (const { prompt } of run.nodeCalls) {
    assert.ok(prompt.includes("plan_id: p1"), "every plan agent's prompt names the plan_id");
    assert.match(prompt, /contracts\//, "every plan agent's prompt names the contract paths");
  }

  const start = skill.indexOf('elif choice == "re-plan":');
  const end = skill.indexOf("# else: fall through to fresh plan");
  const branch = skill.slice(start, end);
  assert.ok(branch.includes("_write_file(plan_config.output_path, merged.plan)"), "the skill writes the merged result to the plan file");
});

test("edge-7-explicit-go-answer-records-plan-go-in-ledger", async () => {
  const { mkdtemp, mkdir, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const { baseLedger } = await import("./ledger-fixture.mjs");
  const { askReason, fileHash, gatesFor, recordAnswer } = await import("../../shared-node/gates.mjs");
  const { loadStages } = await import("../../shared-node/stages.mjs");
  const contract = loadStages(fileURLToPath(new URL("../..", import.meta.url)));

  const root = await mkdtemp(join(tmpdir(), "plan-go-answer-"));
  await mkdir(join(root, ".pairingbuddy", "run", "task"), { recursive: true });
  await writeFile(join(root, ".pairingbuddy", "test-config.json"), "{}\n");
  const asking = {
    ...baseLedger(),
    taskType: "plan",
    configHash: fileHash(join(root, ".pairingbuddy", "test-config.json")),
    policy: { mode: "auto", source: "constant" },
    needsHuman: { gate: "G:plan-done", reason: "the plan is done", seq: 1, askedAt: new Date().toISOString() },
  };
  const gates = gatesFor(contract, "plan");
  const gate = { name: "G:plan-done", class: "continue" };

  const beforeAnswer = askReason(contract, asking, gate, root);
  const goAnswered = recordAnswer(asking, "G:plan-done", "go plan and then execute", gates);
  const approved = recordAnswer(asking, "G:plan-done", "approve", gates);

  assert.equal(typeof beforeAnswer, "string", "before the human answers, the gate asks even in auto mode");
  assert.deepEqual(goAnswered.planGo, { source: "human", answer: "go plan and then execute" }, "pb records the explicit go answer as ledger.planGo from the human");
  assert.equal(askReason(contract, goAnswered, gate, root), null, "after that answer the gate is skipped");
  assert.equal(approved.planGo, undefined, "an ordinary approve records no planGo");
});

test("edge-9-go-answer-recorded-by-pb-into-ledger-plan-go", async () => {
  const { fileURLToPath } = await import("node:url");
  const { baseLedger } = await import("./ledger-fixture.mjs");
  const { gateAnswer, gateQuestion, gatesFor, recordAnswer, typedAnswerOf } = await import("../../shared-node/gates.mjs");
  const { loadStages } = await import("../../shared-node/stages.mjs");
  const { recordTyped } = await import("../../shared-node/typed-record.mjs");
  const contract = loadStages(fileURLToPath(new URL("../..", import.meta.url)));
  const gates = gatesFor(contract, "plan");
  const question = gateQuestion("G:plan-done", { taskType: "plan" });
  const asking = {
    ...baseLedger(),
    taskType: "plan",
    seq: 3,
    stage: { name: "plan-done", status: "done", runId: "r1", attempt: 1 },
    stages: [{ name: "plan-done", status: "done" }],
    needsHuman: { gate: "G:plan-done", reason: "the plan is done", seq: 3, question },
  };
  const go = "go plan and then execute";
  const response = { questions: [question], answers: { [question.question]: go } };

  // The session's tap records a typed answer with recordTyped and a picked choice with gateAnswer and recordAnswer.
  const typed = typedAnswerOf(asking, response);
  const recorded = typed !== null
    ? recordTyped(asking, typed, { gates, types: contract.migratedTypes })
    : recordAnswer(asking, "G:plan-done", gateAnswer(asking, response), gates);

  assert.deepEqual(recorded.planGo, { source: "human", answer: go }, "the human's go answer, given in the session, reaches ledger.planGo through pb's own recording path");
});

test("edge-10-plan-done-asked-through-pb-and-parked", async () => {
  const { readFile } = await import("node:fs/promises");
  const skill = await readFile(new URL("../../skills/planning/SKILL.md", import.meta.url), "utf8");
  const workflowStart = skill.indexOf("# Fresh plan flow");
  const finalStop = skill.indexOf('_stop("Plan complete.', workflowStart);
  assert.ok(workflowStart >= 0 && finalStop > workflowStart, "the fresh plan flow ends in the plan-complete stop");
  const beforeStop = skill.slice(workflowStart, finalStop);

  assert.ok(beforeStop.includes("G:plan-done"), "the fresh plan flow reaches G:plan-done before it stops");
  assert.ok(skill.includes("pb gate eval"), "the planning skill asks the gate through pb gate eval, not by its name alone");
  assert.match(skill, /auto/i, "the planning skill says G:plan-done asks the human even in auto mode");
  assert.ok(skill.includes("pb unit park"), "the planning skill parks the plan run with pb unit park while the human has not answered");
  assert.ok(skill.includes("pb status --action"), "the planning skill follows pb status --action at the gate");
});

test("edge-11-replan-matches-task-key-regardless-of-tick-and-notes-non-plan", async () => {
  const { mergeReplan } = await import("../../shared-node/replan.mjs");
  const original = [
    "## Tasks",
    "",
    "- [x] **Task 1: Done work**",
    "  - Files: a.mjs",
    "",
    "- [ ] **Task 2: Open work**",
    "  - Files: b.mjs",
    "",
  ].join("\n");
  const unticked = [
    "## Tasks",
    "",
    "- [ ] **Task 1: Done work, reworded**",
    "  - Files: changed.mjs",
    "",
    "- [ ] **Task 2: Open work, replanned**",
    "  - Files: c.mjs",
    "",
  ].join("\n");

  const merged = mergeReplan(original, unticked);
  const notPlan = mergeReplan(original, "Sorry, I could not produce a plan for this.");

  assert.ok(merged.plan.includes("- [x] **Task 1: Done work**\n  - Files: a.mjs"), "the checked task comes back byte for byte even when the re-plan returned it unticked");
  assert.equal(merged.plan.match(/\*\*Task 1\b/g).length, 1, "the unticked re-planned Task 1 is replaced, not duplicated beside the original");
  assert.ok(!merged.plan.includes("reworded"), "the re-planned edit to the checked task is gone");
  assert.ok(merged.plan.includes("Task 2: Open work, replanned"), "the unchecked task is still rewritten");
  assert.ok(merged.notes.some((note) => /Task 1/.test(note) && /discard/i.test(note)), "an edit to the checked task, matched by its key, is noted as discarded");
  assert.ok(notPlan.notes.some((note) => /not plan text/i.test(note)), "a return that is not plan text gets an explicit note");
});

test("edge-12-replan-shares-blank-line-tolerant-task-blocks", async () => {
  const { replanInput, mergeReplan } = await import("../../shared-node/replan.mjs");
  const original = [
    "## Tasks",
    "",
    "- [x] **Task 1: Done work**",
    "  - Goal: finished",
    "",
    "  - Files: a.mjs",
    "",
    "- [ ] **Task 2: Open work**",
    "  - Goal: open",
    "",
    "  - Files: b.mjs",
    "",
  ].join("\n");
  const replanned = [
    "## Tasks",
    "",
    "- [ ] **Task 1: Done work, reworded**",
    "  - Goal: reworded",
    "",
    "  - Files: changed.mjs",
    "",
    "- [ ] **Task 2: Open work, replanned**",
    "  - Goal: replanned",
    "",
    "  - Files: c.mjs",
    "",
  ].join("\n");

  const input = replanInput(original);
  const merged = mergeReplan(original, replanned);

  assert.deepEqual(
    input.unchecked,
    ["- [ ] **Task 2: Open work**\n  - Goal: open\n\n  - Files: b.mjs"],
    "the re-plan input keeps the unchecked task whole across the blank line inside it",
  );
  assert.ok(merged.plan.includes("- [x] **Task 1: Done work**\n  - Goal: finished\n\n  - Files: a.mjs"), "the checked task comes back whole, its lines after the inner blank line too");
  assert.ok(!merged.plan.includes("changed.mjs") && !merged.plan.includes("Goal: reworded"), "no line of the re-planned checked task is left behind after the blank line");
  assert.ok(merged.plan.includes("Task 2: Open work, replanned**\n  - Goal: replanned\n\n  - Files: c.mjs"), "the re-planned unchecked task stays whole");
});

test("edge-13-plan-run-opened-and-plan-stage-started-by-skill", async () => {
  const { readFile } = await import("node:fs/promises");
  const skill = await readFile(new URL("../../skills/planning/SKILL.md", import.meta.url), "utf8");

  assert.ok(skill.includes("pb run open --kind plan"), "the planning skill opens the plan run with pb run open --kind plan");
  assert.match(skill, /Workflow tool/, "the planning skill starts the plan stage with the Workflow tool");
  assert.match(skill, /pb status --action[^\n]*(start|stage)|(start|stage)[^\n]*pb status --action/i, "the planning skill follows pb status --action to start the plan stage");
  const open = skill.indexOf("pb run open --kind plan");
  const gate = skill.indexOf('_ask_gate("G:plan-done")');
  assert.ok(open >= 0, "the plan run open is in the planning skill");
  assert.ok(gate >= 0 && open < gate, "the plan run is opened before G:plan-done is asked");
});

test("edge-14-plan-workflow-records-stage-names-s7-asserts", async () => {
  const { default: contract } = await import("../../shared-node/stages-contract.mjs");
  const s7 = await import("../smoke/s7.mjs");
  const contractNames = contract.taskTypes.plan.nodes.map((node) => node.name);

  // S7 reads stage names from the ledger, so the plan workflow must record each node under its own name, not only as "plan".
  const ledger = s7.ledgerOfSnapshots(contractNames.map((name) => ({ kind: "plan", stage: { name } })));
  assert.doesNotThrow(() => s7.assertOrder({ ...ledger, gates: ["G:plan-done"] }), "S7 accepts the contract's node names as the recorded stage names");
  // pb stage finish ends the one active stage (named plan) whatever key it is called with, so a per-node finish would end
  // the stage after the first node. The workflow finishes the stage once, after the last node.
  const run = await runPlan({});
  assert.equal(run.finishes.length, 1, "the plan workflow finishes its stage once");
  assert.equal(run.calls.at(-1), run.finishes[0], "the one finish comes after the last node");
  for (const { prompt } of run.nodeCalls) {
    assert.match(prompt, /Return pb_key exactly as: plan\.\S+\.a1$/,"each node is keyed by pb's attempt, not the session's");
  }
  assert.ok(run.finishes[0].prompt.includes("/pl/cli/pb.mjs") && !run.finishes[0].prompt.includes("/elsewhere"), "the finish runs pb from pb's plugin root, not the session's");
});

test("edge-15-plan-nodes-recorded-by-name-in-ledger", async () => {
  const { default: contract } = await import("../../shared-node/stages-contract.mjs");
  const s7 = await import("../smoke/s7.mjs");
  const nodes = contract.taskTypes.plan.nodes;
  const stageNodes = nodes.filter((node) => !node.gate).map((node) => node.name);

  const run = await runPlan({});
  // pb records a node's stage name from the key of its agent call: plan.<node>.-.rN.aN
  const recorded = run.nodeCalls.map(({ prompt }) => /Return pb_key exactly as: plan\.([^.]+)\./.exec(prompt)?.[1]);
  const snapshots = [...recorded, ...nodes.filter((node) => node.gate).map((node) => node.name)].map((name) => ({ kind: "plan", stage: { name } }));
  const ledger = s7.ledgerOfSnapshots(snapshots.map((snapshot, index) => (nodes[index]?.gate ? { ...snapshot, needsHuman: { gate: nodes[index].gate } } : snapshot)));

  assert.deepEqual(recorded, stageNodes, "each plan node's agent call is keyed by the node's own name, in the contract's order");
  assert.deepEqual(ledger.stages.map((stage) => stage.name), nodes.map((node) => node.name), "the ledger lists every plan node by name, G:plan-done's stage last");
  assert.doesNotThrow(() => s7.assertOrder({ ...ledger, gates: ["G:plan-done"] }), "S7 accepts the recorded stage order");
});
