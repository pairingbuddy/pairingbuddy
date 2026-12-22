// Scenarios iterate-gate-contract, one-pipeline-per-exploration, iterate-asks-under-every-policy and iterate-routes-back:
// explorations run in parallel, each in its own domain, build and gallery pipeline; G:iterate is a decide gate that always
// asks the human under auto and Solo policy and routes back to the stage the human names at the next attempt.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { blockOf, keyInPrompt, runScript } from "./harness.mjs";
import { baseLedger } from "./ledger-fixture.mjs";
import { recordedAnswer, runTap } from "./tap-fixture.mjs";
import { askReason, dueGate, fileHash, gateQuestion, gatesFor, isPassed, reopenStage } from "../../shared-node/gates.mjs";
import { readLedger, writeLedger } from "../../shared-node/ledger.mjs";
import { stageArgs } from "../../shared-node/stage-args.mjs";
import { recordTyped } from "../../shared-node/typed-record.mjs";
import { withStageStatus } from "../../shared-node/stage-graph.mjs";

import { parseKey } from "../../shared-node/keys.mjs";
import { parseLabel } from "../../shared-node/labels.mjs";
import bundled from "../../shared-node/stages-contract.mjs";

const SOURCE = JSON.parse(readFileSync(new URL("../../contracts/stages.json", import.meta.url), "utf8"));

function assertDeclaresIterateAsDecide(label, contract) {
  const design = contract.taskTypes.design;

  assert.ok(design, `${label}: declares the design task type`);
  assert.deepEqual(design.gates["G:iterate"], { class: "decide" }, `${label}: design declares G:iterate as a decide gate`);
}

// G:iterate is a decide gate: the design task type's gates entry declares it, in the source contract and in the bundled one.
test("iterate-gate-declared-decide", () => {
  assertDeclaresIterateAsDecide("contracts/stages.json", SOURCE);
  assertDeclaresIterateAsDecide("shared-node/stages-contract.mjs", bundled);
});

function assertGateSitsOnGalleryOnly(label, contract) {
  const nodes = contract.taskTypes.design.nodes;
  const gateByStage = Object.fromEntries(nodes.map((node) => [node.name, node.gate]));

  assert.deepEqual(
    nodes.map((node) => node.name),
    ["design-domain", "design-build", "design-gallery"],
    `${label}: the design stage order is domain, build, gallery`,
  );
  assert.equal(gateByStage["design-gallery"], "G:iterate", `${label}: design-gallery carries G:iterate`);
  assert.equal(gateByStage["design-domain"], null, `${label}: design-domain carries no gate`);
  assert.equal(gateByStage["design-build"], null, `${label}: design-build carries no gate`);
}

// G:iterate ends each exploration's pipeline: only the last node, design-gallery, carries it.
test("iterate-gate-after-gallery", () => {
  assertGateSitsOnGalleryOnly("contracts/stages.json", SOURCE);
  assertGateSitsOnGalleryOnly("shared-node/stages-contract.mjs", bundled);
});

// One pipeline per exploration: each exploration runs its own domain, build and gallery stages, told apart by exploration id.
// The design workflow bundle is resolved lazily inside the test, so this file loads before workflows/design-ux.js exists.
const designPath = () => fileURLToPath(new URL("../../workflows/design-ux.js", import.meta.url));
const PLUGIN_ROOT = "/plugins/pairingbuddy";
const RUNNER = "pairingbuddy:runner";
const DESIGN_AGENTS = ["pairingbuddy:design-ux-explorer", "pairingbuddy:design-ux-visual-builder", "pairingbuddy:design-ux-gallery-generator"];
const EXPLORATIONS = [{ name: "calm" }, { name: "bold" }, { name: "playful" }];
const STAGE_FINISH_REPLY = JSON.stringify({ ok: true, finished: true, stage: "design-ux", attempt: 1 });

// Recording stand-ins: the runner answers every command with a finished reply, a design agent returns its own key.
const designStandIn = () => async (prompt, opts) => {
  const pb_key = keyInPrompt(prompt);
  if (opts.agentType === RUNNER) {
    const count = Math.max(1, (/<commands>\n([\s\S]*?)\n<\/commands>/.exec(prompt)?.[1] ?? "").split("\n").filter(Boolean).length);
    return { pb_key, cli_exit_code: 0, cli_output: STAGE_FINISH_REPLY, pb_ran: count, pb_docs: Array(count).fill(JSON.parse(STAGE_FINISH_REPLY)) };
  }
  return { pb_key, ambiguity: "", commit_subject: "design", files_changed: [] };
};

test("each-exploration-runs-all-three-stages", async () => {
  const args = { attempt: 1, pluginRoot: PLUGIN_ROOT, task: { description: "three looks for the dashboard" }, explorations: EXPLORATIONS };

  const { calls } = await runScript(designPath(), { args, agent: designStandIn() });

  const designCalls = calls.filter(({ opts }) => DESIGN_AGENTS.includes(opts.agentType));
  assert.equal(designCalls.length, 9, "nine design agents start for three explorations");
  for (const { name } of EXPLORATIONS) {
    const own = designCalls.filter(({ prompt }) => JSON.parse(blockOf(prompt, "paths")).exploration_name === name);
    assert.deepEqual(
      own.map(({ opts }) => opts.agentType),
      DESIGN_AGENTS,
      `${name} runs explorer, visual builder and gallery generator once each, in that order`,
    );
  }
  assert.equal(new Set(designCalls.map(({ prompt }) => keyInPrompt(prompt))).size, 9, "no design agent call is shared between explorations");
});

test("explorations-run-in-parallel", async () => {
  const args = { attempt: 1, pluginRoot: PLUGIN_ROOT, task: { description: "three looks for the dashboard" }, explorations: EXPLORATIONS };
  const inner = designStandIn();
  const firstStartedBeforeReturn = [];
  const startedFirstStages = new Set();
  const agent = async (prompt, opts) => {
    if (opts.agentType !== DESIGN_AGENTS[0]) return inner(prompt, opts);
    startedFirstStages.add(JSON.parse(blockOf(prompt, "paths")).exploration_name);
    // Hold this first stage back long enough for a parallel pipeline to start the others.
    await new Promise((resolve) => setTimeout(resolve, 20));
    firstStartedBeforeReturn.push(startedFirstStages.size);
    return inner(prompt, opts);
  };

  await runScript(designPath(), { args, agent });

  assert.deepEqual(firstStartedBeforeReturn, [3, 3, 3], "all three first stages had started when each one returned");
});

test("exploration-id-in-key-label-and-paths", async () => {
  const args = { attempt: 1, pluginRoot: PLUGIN_ROOT, task: { description: "three looks for the dashboard" }, explorations: EXPLORATIONS };

  const { calls } = await runScript(designPath(), { args, agent: designStandIn() });

  const designCalls = calls.filter(({ opts }) => DESIGN_AGENTS.includes(opts.agentType));
  for (const { name } of EXPLORATIONS) {
    const own = designCalls.filter(({ prompt }) => JSON.parse(blockOf(prompt, "paths")).exploration_name === name);
    assert.equal(own.length, 3, `${name} has three design calls`);
    for (const { prompt, opts } of own) {
      assert.equal(parseKey(keyInPrompt(prompt)).item, name, `${name}: the pb_key carries the exploration id`);
      assert.equal(parseLabel(opts.label).item, name, `${name}: the label carries the exploration id`);
    }
  }
  assert.equal(new Set(designCalls.map(({ prompt }) => keyInPrompt(prompt))).size, 9, "no two keys collide");
  assert.equal(new Set(designCalls.map(({ opts }) => opts.label)).size, 9, "no two labels collide");
});

test("one-exploration-unchanged", async () => {
  const args = { attempt: 1, pluginRoot: PLUGIN_ROOT, task: { description: "one look for the dashboard" }, explorations: [{ name: "calm" }] };

  const { calls, result } = await runScript(designPath(), { args, agent: designStandIn() });

  const designCalls = calls.filter(({ opts }) => DESIGN_AGENTS.includes(opts.agentType));
  assert.deepEqual(
    designCalls.map(({ opts }) => opts.agentType),
    DESIGN_AGENTS,
    "domain, build and gallery run once each, in that order",
  );
  assert.equal(result.explorations.length, 1, "one exploration is returned");
  assert.equal(result.explorations[0].exploration, "calm", "the result names the exploration");
  assert.deepEqual(
    result.explorations[0].results.map((stageResult) => stageResult.pb_key),
    designCalls.map(({ prompt }) => keyInPrompt(prompt)),
    "the exploration returns its three stage results in order",
  );
});

// The design session as the designing skill records it: the one place pb reads the explorations from.
function writeSession(root, names) {
  mkdirSync(join(root, ".pairingbuddy", "design-ux"), { recursive: true });
  const explorations = Object.fromEntries(names.map((name) => [name, { output_path: "designs", type: "experience", status: "exploring" }]));
  writeFileSync(join(root, ".pairingbuddy", "design-ux", "session.json"), JSON.stringify({ explorations }));
}

// G:iterate asks the human under every policy that is not a pass for a decide gate.
test("iterate-asks-under-auto", () => {
  const root = mkdtempSync(join(tmpdir(), "many-explorations-"));
  mkdirSync(join(root, ".pairingbuddy", "run", "task"), { recursive: true });
  writeFileSync(join(root, ".pairingbuddy", "test-config.json"), "{}\n");
  const ledger = {
    ...baseLedger(),
    taskType: "design",
    configHash: fileHash(join(root, ".pairingbuddy", "test-config.json")),
    policy: { mode: "auto", source: "constant" },
  };
  const iterate = { name: "G:iterate", class: "decide", stage: "design-gallery" };

  const reason = askReason(bundled, ledger, iterate, root);

  assert.equal(reason, "it is a decide gate, which always asks", "G:iterate asks under auto because it is a decide gate");
});

test("iterate-asks-under-solo", () => {
  const root = mkdtempSync(join(tmpdir(), "many-explorations-"));
  mkdirSync(join(root, ".pairingbuddy", "run", "task"), { recursive: true });
  writeFileSync(join(root, ".pairingbuddy", "test-config.json"), "{}\n");
  const ledger = {
    ...baseLedger(),
    taskType: "design",
    configHash: fileHash(join(root, ".pairingbuddy", "test-config.json")),
    policy: { mode: "auto", source: "PAIRINGBUDDY_GATE_POLICY" },
  };
  const iterate = { name: "G:iterate", class: "decide", stage: "design-gallery" };

  const reason = askReason(bundled, ledger, iterate, root);

  assert.equal(reason, "it is a decide gate, which always asks", "G:iterate asks under Solo's script-set auto policy, never passes");
});

test("iterate-asks-when-not-auto", () => {
  const iterate = { name: "G:iterate", class: "decide", stage: "design-gallery" };

  for (const mode of ["manual", ""]) {
    const root = mkdtempSync(join(tmpdir(), "many-explorations-"));
    mkdirSync(join(root, ".pairingbuddy", "run", "task"), { recursive: true });
    writeFileSync(join(root, ".pairingbuddy", "test-config.json"), "{}\n");
    const ledger = {
      ...baseLedger(),
      taskType: "design",
      configHash: fileHash(join(root, ".pairingbuddy", "test-config.json")),
      policy: { mode, source: "constant" },
    };

    const reason = askReason(bundled, ledger, iterate, root);

    assert.equal(typeof reason, "string", `G:iterate asks under policy "${mode}", never passes`);
    assert.notEqual(reason, null, `G:iterate has a reason to ask under policy "${mode}"`);
  }
});

test("continue-gate-still-auto-passes", () => {
  const root = mkdtempSync(join(tmpdir(), "many-explorations-"));
  mkdirSync(join(root, ".pairingbuddy", "run", "task"), { recursive: true });
  writeFileSync(join(root, ".pairingbuddy", "test-config.json"), "{}\n");
  const ledger = {
    ...baseLedger(),
    taskType: "design",
    configHash: fileHash(join(root, ".pairingbuddy", "test-config.json")),
    policy: { mode: "auto", source: "constant" },
  };
  const iterate = { name: "G:iterate", class: "decide", stage: "design-gallery" };
  const continueGate = { name: "G:continue-sample", class: "continue", stage: "design-gallery" };

  const continueReason = askReason(bundled, ledger, continueGate, root);
  const iterateReason = askReason(bundled, ledger, iterate, root);

  assert.equal(continueReason, null, "a continue gate with complete evidence passes under auto");
  assert.notEqual(iterateReason, null, "G:iterate still asks in the same run");
});

// The human's answer at G:iterate routes the exploration back to the named stage, which runs again at the next attempt.
test("route-back-to-domain", async () => {
  const routeBack = { exploration: "calm", stage: "design-domain" };
  const args = { attempt: 2, pluginRoot: PLUGIN_ROOT, task: { description: "one look for the dashboard" }, explorations: [{ name: "calm" }], routeBack };

  const { calls } = await runScript(designPath(), { args, agent: designStandIn() });

  const domainCalls = calls.filter(({ opts }) => opts.agentType === DESIGN_AGENTS[0]);
  assert.equal(domainCalls.length, 1, "design-domain runs again once");
  const laterCalls = calls.filter(({ opts }) => DESIGN_AGENTS.slice(1).includes(opts.agentType));
  assert.equal(laterCalls.length, 2, "design-build and design-gallery run again after it");
  const [{ prompt, opts }] = domainCalls;
  assert.equal(parseKey(keyInPrompt(prompt)).stage, "design-domain", "the re-run is the design-domain stage");
  assert.equal(parseKey(keyInPrompt(prompt)).attempt, 2, "the re-run's pb_key carries attempt 2");
  assert.equal(parseKey(keyInPrompt(prompt)).item, "calm", "the re-run's pb_key carries the same exploration id");
  assert.equal(JSON.parse(blockOf(prompt, "paths")).exploration_name, "calm", "the re-run's paths block names the same exploration");
});

test("route-back-to-build", async () => {
  const routeBack = { exploration: "calm", stage: "design-build" };
  const args = { attempt: 2, pluginRoot: PLUGIN_ROOT, task: { description: "one look for the dashboard" }, explorations: [{ name: "calm" }], routeBack };

  const inner = designStandIn();
  const agent = async (prompt, opts) =>
    opts.agentType === "pairingbuddy:lens" ? { pb_key: keyInPrompt(prompt), findings: [], limits: [] } : inner(prompt, opts);

  const { calls } = await runScript(designPath(), { args, agent });

  const designCalls = calls.filter(({ opts }) => DESIGN_AGENTS.includes(opts.agentType));
  const domainCalls = designCalls.filter(({ opts }) => opts.agentType === DESIGN_AGENTS[0]);
  assert.equal(domainCalls.length, 0, "design-domain is not run again, its attempt-1 result stands");
  const lensCalls = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:lens");
  assert.equal(lensCalls.length, 6, "the six critique lenses run again after the builder");
  for (const { prompt, opts } of lensCalls) {
    assert.equal(parseKey(keyInPrompt(prompt)).stage, "design-build", "each lens is a design-build stage call");
    assert.equal(parseKey(keyInPrompt(prompt)).attempt, 2, "each lens key carries attempt 2");
  }
  const buildCalls = designCalls.filter(({ opts }) => opts.agentType === DESIGN_AGENTS[1]);
  assert.equal(buildCalls.length, 1, "design-build runs again once");
  assert.equal(designCalls.filter(({ opts }) => opts.agentType === DESIGN_AGENTS[2]).length, 1, "design-gallery runs again after it");
  const [{ prompt, opts }] = buildCalls;
  assert.equal(parseKey(keyInPrompt(prompt)).stage, "design-build", "the re-run is the design-build stage");
  assert.equal(parseKey(keyInPrompt(prompt)).attempt, 2, "the re-run's pb_key carries attempt 2");
  assert.equal(JSON.parse(blockOf(prompt, "paths")).exploration_name, "calm", "the re-run's paths block names the same exploration");
});

test("route-back-to-gallery", async () => {
  const routeBack = { exploration: "calm", stage: "design-gallery" };
  const args = { attempt: 2, pluginRoot: PLUGIN_ROOT, task: { description: "one look for the dashboard" }, explorations: [{ name: "calm" }], routeBack };

  const { calls } = await runScript(designPath(), { args, agent: designStandIn() });

  const designCalls = calls.filter(({ opts }) => DESIGN_AGENTS.includes(opts.agentType));
  assert.equal(designCalls.length, 1, "only one design agent starts");
  const [{ prompt, opts }] = designCalls;
  assert.equal(opts.agentType, DESIGN_AGENTS[2], "the one agent is the gallery generator, domain and build are not run again");
  assert.equal(parseKey(keyInPrompt(prompt)).stage, "design-gallery", "the re-run is the design-gallery stage");
  assert.equal(parseKey(keyInPrompt(prompt)).attempt, 2, "the re-run's pb_key carries attempt 2");
  assert.equal(JSON.parse(blockOf(prompt, "paths")).exploration_name, "calm", "the re-run's paths block names the same exploration");
});

test("route-back-new-attempt-key", async () => {
  const routeBack = { exploration: "calm", stage: "design-gallery" };
  const args = { attempt: 2, pluginRoot: PLUGIN_ROOT, task: { description: "one look for the dashboard" }, explorations: [{ name: "calm" }], routeBack };

  const { calls } = await runScript(designPath(), { args, agent: designStandIn() });

  const { prompt, opts } = calls.find(({ opts }) => opts.agentType === DESIGN_AGENTS[2]);
  assert.equal(parseKey(keyInPrompt(prompt)).attempt, 2, "the re-run's pb_key carries attempt 2, so its return is not reused from attempt 1");
  assert.equal(parseLabel(opts.label).round, 2, "the re-run's label carries attempt 2 in its round field");
});

test("route-back-one-exploration-only", async () => {
  const routeBack = { exploration: "bold", stage: "design-build" };
  const args = { attempt: 2, pluginRoot: PLUGIN_ROOT, task: { description: "three looks for the dashboard" }, explorations: EXPLORATIONS, routeBack };

  const { calls } = await runScript(designPath(), { args, agent: designStandIn() });

  const designCalls = calls.filter(({ opts }) => DESIGN_AGENTS.includes(opts.agentType));
  assert.equal(designCalls.length, 2, "only the routed-back stage and the later one of the routed-back exploration start");
  for (const { prompt } of designCalls) assert.equal(JSON.parse(blockOf(prompt, "paths")).exploration_name, "bold");
  const [{ prompt, opts }] = designCalls;
  assert.equal(JSON.parse(blockOf(prompt, "paths")).exploration_name, "bold", "the one stage that starts belongs to the routed-back exploration");
  assert.equal(parseKey(keyInPrompt(prompt)).item, "bold", "the pb_key carries the routed-back exploration id");
  assert.equal(parseKey(keyInPrompt(prompt)).attempt, 2, "the routed-back stage runs at attempt 2");
});

test("route-back-asks-again-after-rerun", () => {
  const root = mkdtempSync(join(tmpdir(), "many-explorations-"));
  mkdirSync(join(root, ".pairingbuddy", "run", "task"), { recursive: true });
  writeFileSync(join(root, ".pairingbuddy", "test-config.json"), "{}\n");
  const gates = gatesFor(bundled, "design");
  const answered = {
    ...baseLedger(),
    taskType: "design",
    configHash: fileHash(join(root, ".pairingbuddy", "test-config.json")),
    policy: { mode: "auto", source: "constant" },
    stages: [{ name: "design-gallery", status: "done" }],
    gates: { "G:iterate": { source: "human", answer: "approve" } },
  };
  const iterate = gates.find(({ name }) => name === "G:iterate");

  const routedBack = reopenStage(answered, "G:iterate", gates);
  const duringRerun = dueGate(gates, routedBack);
  const rerunDone = withStageStatus(routedBack, "design-gallery", "done");

  assert.equal(duringRerun, undefined, "G:iterate is not due while the routed-back stage is still running");
  assert.equal(dueGate(gates, rerunDone)?.name, "G:iterate", "G:iterate comes due again once the routed-back stage finishes");
  assert.equal(isPassed(rerunDone, "G:iterate"), false, "G:iterate no longer stays passed after the rerun");
  assert.notEqual(askReason(bundled, rerunDone, iterate, root), null, "G:iterate asks again after the rerun");
});

// Scenario iterate-answer-routes-back: the human's answer at G:iterate reaches the design stage as its route-back, through pb's own records.
test("typed-iterate-answer-routes-back", async () => {
  const root = mkdtempSync(join(tmpdir(), "many-explorations-"));
  const ledgerPath = join(root, ".pairingbuddy", "run", "task", "ledger.json");
  mkdirSync(join(root, ".pairingbuddy", "run", "task"), { recursive: true });
  const asked = {
    ...baseLedger(),
    taskType: "design",
    stage: { name: "design-gallery", status: "done", runId: "r1", attempt: 1 },
    stages: [{ name: "design-gallery", status: "done" }],
    needsHuman: { gate: "G:iterate", reason: "it is a decide gate, which always asks", seq: 0, question: gateQuestion("G:iterate", { taskType: "design" }) },
  };
  writeLedger(ledgerPath, recordTyped(asked, "calm design-build", { root, gates: gatesFor(bundled, "design") }));
  const restarted = { ...readLedger(ledgerPath), stage: { name: "design-gallery", status: "active", runId: null, attempt: 2 } };
  const inner = designStandIn();
  const agent = async (prompt, opts) =>
    opts.agentType === "pairingbuddy:lens" ? { pb_key: keyInPrompt(prompt), findings: [], limits: [] } : inner(prompt, opts);

  writeSession(root, ["calm", "bold"]);

  const handed = stageArgs(restarted, root, PLUGIN_ROOT);

  assert.deepEqual(handed.routeBack, { exploration: "calm", stage: "design-build" }, "pb hands the stage the route the typed answer named");

  const { calls } = await runScript(designPath(), { args: {}, pbArgs: handed, agent });

  const designCalls = calls.filter(({ opts }) => DESIGN_AGENTS.includes(opts.agentType));
  assert.deepEqual(
    designCalls.map(({ prompt, opts }) => [JSON.parse(blockOf(prompt, "paths")).exploration_name, opts.agentType]),
    [["calm", DESIGN_AGENTS[1]], ["calm", DESIGN_AGENTS[2]]],
    "only calm's design-build and design-gallery run: no design-domain and nothing for bold",
  );
  const lensItems = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:lens").map(({ prompt }) => parseKey(keyInPrompt(prompt)).item);
  assert.equal(lensItems.length, 6, "the six critique lenses read the rebuilt design");
  assert.ok(lensItems.every((item) => item.startsWith("calm-")), "every critique lens belongs to calm");
});

test("redo-with-notes-routes-back", async () => {
  const root = mkdtempSync(join(tmpdir(), "many-explorations-"));
  const ledgerPath = join(root, ".pairingbuddy", "run", "task", "ledger.json");
  mkdirSync(join(root, ".pairingbuddy", "run", "task"), { recursive: true });
  const question = gateQuestion("G:iterate", { taskType: "design" });
  writeLedger(ledgerPath, {
    ...baseLedger(),
    taskType: "design",
    stage: { name: "design-gallery", status: "done", runId: "r1", attempt: 1 },
    stages: [{ name: "design-gallery", status: "done" }],
    needsHuman: { gate: "G:iterate", reason: "it is a decide gate, which always asks", seq: 0, question },
  });
  runTap({ dir: root }, recordedAnswer({ dir: root }, question, "redo", { notes: "bold design-gallery" }));
  const answered = readLedger(ledgerPath);
  assert.equal(answered.needsHuman, null, "the tap recorded the redo answer at G:iterate");
  const restarted = { ...answered, stage: { name: "design-gallery", status: "active", runId: null, attempt: 2 } };

  writeSession(root, ["calm", "bold"]);

  const handed = stageArgs(restarted, root, PLUGIN_ROOT);

  assert.deepEqual(handed.routeBack, { exploration: "bold", stage: "design-gallery" }, "pb hands the stage the route the redo notes named");

  const { calls } = await runScript(designPath(), { args: {}, pbArgs: handed, agent: designStandIn() });

  const designCalls = calls.filter(({ opts }) => DESIGN_AGENTS.includes(opts.agentType));
  assert.deepEqual(
    designCalls.map(({ prompt, opts }) => [JSON.parse(blockOf(prompt, "paths")).exploration_name, opts.agentType]),
    [["bold", DESIGN_AGENTS[2]]],
    "only bold's design-gallery runs",
  );
});

test("later-redo-drops-earlier-route", async () => {
  const root = mkdtempSync(join(tmpdir(), "many-explorations-"));
  const ledgerPath = join(root, ".pairingbuddy", "run", "task", "ledger.json");
  mkdirSync(join(root, ".pairingbuddy", "run", "task"), { recursive: true });
  const question = gateQuestion("G:iterate", { taskType: "design" });
  const askedAtIterate = (ledger, attempt) => ({
    ...ledger,
    stage: { name: "design-gallery", status: "done", runId: `r${attempt}`, attempt },
    stages: [{ name: "design-gallery", status: "done" }],
    needsHuman: { gate: "G:iterate", reason: "it is a decide gate, which always asks", seq: 0, question },
  });
  writeLedger(ledgerPath, askedAtIterate({ ...baseLedger(), taskType: "design" }, 1));
  runTap({ dir: root }, recordedAnswer({ dir: root }, question, "redo", { notes: "calm design-build" }));
  writeLedger(ledgerPath, askedAtIterate(readLedger(ledgerPath), 2));
  runTap({ dir: root }, recordedAnswer({ dir: root }, question, "redo"));
  const answered = readLedger(ledgerPath);
  assert.equal(answered.needsHuman, null, "the tap recorded the later redo at G:iterate");
  const restarted = { ...answered, stage: { name: "design-gallery", status: "active", runId: null, attempt: 3 } };
  const inner = designStandIn();
  const agent = async (prompt, opts) =>
    opts.agentType === "pairingbuddy:lens" ? { pb_key: keyInPrompt(prompt), findings: [], limits: [] } : inner(prompt, opts);

  writeSession(root, ["calm", "bold"]);

  const handed = stageArgs(restarted, root, PLUGIN_ROOT);

  assert.equal(handed.routeBack, undefined, "pb hands the stage no route after a redo that names none");

  const { calls } = await runScript(designPath(), { args: {}, pbArgs: handed, agent });

  const designCalls = calls.filter(({ opts }) => DESIGN_AGENTS.includes(opts.agentType));
  for (const name of ["calm", "bold"]) {
    assert.deepEqual(
      designCalls.filter(({ prompt }) => JSON.parse(blockOf(prompt, "paths")).exploration_name === name).map(({ opts }) => opts.agentType),
      DESIGN_AGENTS,
      `${name} runs all its stages`,
    );
  }
});

// Scenario bad-exploration-name-fails-alone: a bad exploration name fails only its own pipeline.
test("name-outside-key-rule-fails-alone", async () => {
  const args = { attempt: 1, pluginRoot: PLUGIN_ROOT, task: { description: "three looks for the dashboard" }, explorations: [{ name: "calm" }, { name: "Bad/Name" }, { name: "bold" }] };

  const { calls, result } = await runScript(designPath(), { args, agent: designStandIn() });

  const designCalls = calls.filter(({ opts }) => DESIGN_AGENTS.includes(opts.agentType));
  assert.deepEqual(
    designCalls.map(({ prompt }) => JSON.parse(blockOf(prompt, "paths")).exploration_name).sort(),
    ["bold", "bold", "bold", "calm", "calm", "calm"],
    "no agent starts for the refused name",
  );
  for (const name of ["calm", "bold"]) {
    assert.deepEqual(
      designCalls.filter(({ prompt }) => JSON.parse(blockOf(prompt, "paths")).exploration_name === name).map(({ opts }) => opts.agentType),
      DESIGN_AGENTS,
      `${name} runs all its stages`,
    );
  }
  const refused = result.explorations.find(({ exploration }) => exploration === "Bad/Name");
  assert.deepEqual(refused.results, [], "the refused exploration has no stage results");
  assert.match(refused.reason, /name/i, "its result says why its name was refused");
  assert.equal(result.stopReason, undefined, "the stage finishes with no stop");
});

test("missing-or-dash-name-fails-alone", async () => {
  const args = { attempt: 1, pluginRoot: PLUGIN_ROOT, task: { description: "one look for the dashboard" }, explorations: [{}, { name: "-" }, { name: "calm" }] };

  const { calls, result } = await runScript(designPath(), { args, agent: designStandIn() });

  const designCalls = calls.filter(({ opts }) => DESIGN_AGENTS.includes(opts.agentType));
  assert.deepEqual(
    designCalls.map(({ prompt, opts }) => [JSON.parse(blockOf(prompt, "paths")).exploration_name, opts.agentType]),
    DESIGN_AGENTS.map((agentType) => ["calm", agentType]),
    "only calm's stages start: no agent for the missing name or '-'",
  );
  const [unnamed, dashed, calm] = result.explorations;
  for (const [label, refused] of [["the missing name", unnamed], ["'-'", dashed]]) {
    assert.deepEqual(refused.results, [], `${label}: no stage results`);
    assert.match(refused.reason ?? "", /name/i, `${label}: its result says why it was refused`);
  }
  assert.equal(calm.reason, undefined, "calm is not refused");
  assert.equal(result.stopReason, undefined, "the stage finishes with no stop");
});

test("name-too-long-for-critique-fails-alone", async () => {
  // Both names are legal key tokens. "-information-architecture" (25) takes the first past 64 characters in the first
  // critique round; the second passes 64 only with a later round's "-r3" (3) added as well.
  const tooLongAtOnce = "a".repeat(40);
  const tooLongLater = "b".repeat(37);
  const args = { attempt: 1, pluginRoot: PLUGIN_ROOT, task: { description: "three looks for the dashboard" }, explorations: [{ name: tooLongAtOnce }, { name: tooLongLater }, { name: "calm" }] };
  const inner = designStandIn();
  const agent = async (prompt, opts) =>
    opts.agentType === "pairingbuddy:lens" ? { pb_key: keyInPrompt(prompt), findings: [], limits: [] } : inner(prompt, opts);

  const { calls, result } = await runScript(designPath(), { args, agent });

  const designCalls = calls.filter(({ opts }) => DESIGN_AGENTS.includes(opts.agentType));
  assert.deepEqual(
    designCalls.map(({ prompt, opts }) => [JSON.parse(blockOf(prompt, "paths")).exploration_name, opts.agentType]),
    DESIGN_AGENTS.map((agentType) => ["calm", agentType]),
    "only calm's stages start: no design agent for a name too long for its critique",
  );
  const lensItems = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:lens").map(({ prompt }) => parseKey(keyInPrompt(prompt)).item);
  assert.equal(lensItems.length, 6, "only calm's six critique lenses start");
  assert.ok(lensItems.every((item) => item.startsWith("calm-")), "every critique lens belongs to calm");
  const [atOnce, later, calm] = result.explorations;
  for (const [label, refused] of [["40 characters", atOnce], ["37 characters", later]]) {
    assert.deepEqual(refused.results, [], `${label}: no stage results`);
    assert.match(refused.reason ?? "", /name/i, `${label}: its result says why its name was refused`);
  }
  assert.equal(calm.reason, undefined, "calm is not refused");
  assert.equal(result.stopReason, undefined, "the stage finishes with no stop");
});

test("duplicate-name-fails-alone", async () => {
  const args = { attempt: 1, pluginRoot: PLUGIN_ROOT, task: { description: "two looks for the dashboard" }, explorations: [{ name: "calm" }, { name: "calm" }, { name: "bold" }] };
  const inner = designStandIn();
  const agent = async (prompt, opts) =>
    opts.agentType === "pairingbuddy:lens" ? { pb_key: keyInPrompt(prompt), findings: [], limits: [] } : inner(prompt, opts);

  const { calls, result } = await runScript(designPath(), { args, agent });

  const designCalls = calls.filter(({ opts }) => DESIGN_AGENTS.includes(opts.agentType));
  for (const name of ["calm", "bold"]) {
    assert.deepEqual(
      designCalls.filter(({ prompt }) => JSON.parse(blockOf(prompt, "paths")).exploration_name === name).map(({ opts }) => opts.agentType),
      DESIGN_AGENTS,
      `${name} runs its pipeline exactly once`,
    );
  }
  const keys = calls.filter(({ opts }) => opts.agentType !== RUNNER).map(({ prompt }) => keyInPrompt(prompt));
  assert.equal(new Set(keys).size, keys.length, "no two agent calls share a key");
  const [first, repeat, bold] = result.explorations;
  assert.equal(first.reason, undefined, "the first 'calm' is not refused");
  assert.equal(first.results.length, 3, "the first 'calm' returns its three stage results");
  assert.deepEqual(repeat.results, [], "the repeated 'calm' has no stage results");
  assert.match(repeat.reason ?? "", /name/i, "the repeated 'calm' says why its name was refused");
  assert.equal(bold.reason, undefined, "bold is not refused");
  assert.equal(result.stopReason, undefined, "the stage finishes with no stop");
});
