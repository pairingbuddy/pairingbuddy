import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { readLedger } from "../../shared-node/ledger.mjs";
import { stageArgs } from "../../shared-node/stage-args.mjs";
import { assertAllowed, ROOT, runGate } from "./gate-harness.mjs";
import { keyInPrompt, runScript } from "./harness.mjs";
import { execFileSync } from "./pb-in-process.mjs";
import { stageCall } from "./workflow-fixture.mjs";

// Control-flow tests for the built design stages. The agents are recording stand-ins. The bundle paths are resolved
// lazily inside each real test, so this file loads before workflows/design-*.js exist.
const stagePath = (name) => fileURLToPath(new URL(`../../workflows/${name}.js`, import.meta.url));
const contractPath = fileURLToPath(new URL("../../contracts/stages.json", import.meta.url));
const PLUGIN_ROOT = "/plugins/pairingbuddy";
const TASK = { description: "design a booking app for physiotherapists" };
const ARGS = { attempt: 1, pluginRoot: PLUGIN_ROOT, task: TASK };
const RUNNER = "pairingbuddy:runner";
const STAGE_ORDER = ["design-domain", "design-build", "design-gallery"];
const STAGE_AGENTS = {
  "design-domain": "pairingbuddy:design-ux-explorer",
  "design-build": "pairingbuddy:design-ux-visual-builder",
  "design-gallery": "pairingbuddy:design-ux-gallery-generator",
};

// The runner relays pb's answer; every command is answered as accepted. A design agent returns an empty schema result.
// The key rides in the prompt only: one schema for every call keeps the prompt cache.
const standIn = () => async (prompt, opts) => {
  const pb_key = keyInPrompt(prompt);
  if (opts.agentType === RUNNER) {
    return { pb_key, cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, finished: true, committed: true }) };
  }
  return { pb_key, ambiguity: "", notes: "", commit_subject: "design: explore", files_changed: [] };
};

test("one exploration runs design-domain then design-build then design-gallery, each starting one agent once", async () => {
  const contract = JSON.parse(readFileSync(contractPath, "utf8"));
  const nodes = contract.taskTypes.design.nodes;
  const agentsStarted = [];

  for (const { name } of nodes) {
    const { calls } = await runScript(stagePath(name), { args: ARGS, agent: standIn() });
    agentsStarted.push(calls.filter(({ opts }) => opts.agentType !== RUNNER).map(({ opts }) => opts.agentType));
  }

  assert.deepEqual(nodes.map((node) => node.name), STAGE_ORDER, "the contract orders the exploration: domain, build, gallery");
  assert.deepEqual(
    agentsStarted,
    nodes.map((node) => [`pairingbuddy:${node.evidence[0].replace("artifact:", "")}`]),
    "each contract node's stage starts once the agent its evidence names",
  );
  assert.deepEqual(agentsStarted, STAGE_ORDER.map((stage) => [STAGE_AGENTS[stage]]), "those agents are the design-ux explorer, visual builder and gallery generator");
});

test("when design-domain has no valid result design-build and design-gallery do not start", async (t) => {
  const refusal = "pb: the run stopped: design-domain returned no valid result";
  const domainRefuses = async (prompt, opts) =>
    opts.agentType === RUNNER ? { pb_key: keyInPrompt(prompt), cli_exit_code: 1, cli_output: refusal, pb_ran: 1, pb_docs: [null] } : standIn()(prompt, opts);

  const built = builtFromSources(t, ["design-domain"]);

  const { calls, result } = await runScript(join(built, "design-domain.js"), { args: ARGS, agent: domainRefuses });

  const agentsStarted = calls.filter(({ opts }) => opts.agentType !== RUNNER).map(({ opts }) => opts.agentType);
  assert.equal(result.stopReason, "run-stopped", "design-domain reports the stop");
  assert.deepEqual(agentsStarted, [STAGE_AGENTS["design-domain"]], "only design-ux-explorer was started: no build or gallery agent");
  assert.equal(calls.some(({ prompt }) => /design-build|design-gallery/.test(prompt)), false, "no call names a later stage");
});

test("design-domain starts design-ux-explorer with a paths block and a schema and takes a matching result", async (t) => {
  const returned = { pb_key: null, ambiguity: "", notes: "domain explored", commit_subject: "design: explore domain", files_changed: [] };
  const agent = async (prompt, opts) => {
    if (opts.agentType === RUNNER) return standIn()(prompt, opts);
    returned.pb_key = keyInPrompt(prompt);
    return { ...returned };
  };
  const built = builtFromSources(t, ["design-domain"]);

  const { calls, result } = await runScript(join(built, "design-domain.js"), { args: ARGS, agent });

  const explorer = calls.filter(({ opts }) => opts.agentType === STAGE_AGENTS["design-domain"]);
  assert.equal(explorer.length, 1, "design-ux-explorer is started once");
  const { prompt, opts } = explorer[0];
  assert.match(prompt, /<paths>\n\{.*\}\n<\/paths>/s, "the prompt holds a paths block");
  assert.doesNotMatch(prompt, /current-batch\.json|test-state\.json/, "no legacy flat file is named");
  assert.equal(opts.schema.type, "object", "the agent is given a result schema");
  assert.ok(opts.schema.required.includes("pb_key"), "the schema asks for the pb key");
  assert.equal(keyInPrompt(prompt), "design-domain.design-ux-explorer.-.r1.a1", "the prompt names the pinned key");
  assert.deepEqual(result.result, returned, "the matching result is taken as the stage result");
});

test("design-build starts design-ux-visual-builder with a paths block and a schema and takes a matching result", async (t) => {
  const returned = { pb_key: null, ambiguity: "", notes: "previews built", commit_subject: "design: build previews", files_changed: [] };
  const agent = async (prompt, opts) => {
    if (opts.agentType === RUNNER) return standIn()(prompt, opts);
    returned.pb_key = keyInPrompt(prompt);
    return { ...returned };
  };
  const built = builtFromSources(t, ["design-build"]);

  const { calls, result } = await runScript(join(built, "design-build.js"), { args: ARGS, agent });

  const builder = calls.filter(({ opts }) => opts.agentType === STAGE_AGENTS["design-build"]);
  assert.equal(builder.length, 1, "design-ux-visual-builder is started once");
  const { prompt, opts } = builder[0];
  assert.match(prompt, /<paths>\n\{.*\}\n<\/paths>/s, "the prompt holds a paths block");
  assert.doesNotMatch(prompt, /current-batch\.json|test-state\.json/, "no legacy flat file is named");
  assert.equal(opts.schema.type, "object", "the agent is given a result schema");
  assert.ok(opts.schema.required.includes("pb_key"), "the schema asks for the pb key");
  assert.equal(keyInPrompt(prompt), "design-build.design-ux-visual-builder.-.r1.a1", "the prompt names the pinned key");
  assert.deepEqual(result.result, returned, "the matching result is taken as the stage result");
});

test("design-gallery starts design-ux-gallery-generator with a paths block and a schema and takes a matching result", async (t) => {
  const returned = { pb_key: null, ambiguity: "", notes: "gallery generated", commit_subject: "design: generate gallery", files_changed: [] };
  const agent = async (prompt, opts) => {
    if (opts.agentType === RUNNER) return standIn()(prompt, opts);
    returned.pb_key = keyInPrompt(prompt);
    return { ...returned };
  };

  const built = builtFromSources(t, ["design-gallery"]);

  const { calls, result } = await runScript(join(built, "design-gallery.js"), { args: ARGS, agent });

  const generator = calls.filter(({ opts }) => opts.agentType === STAGE_AGENTS["design-gallery"]);
  assert.equal(generator.length, 1, "design-ux-gallery-generator is started once");
  const { prompt, opts } = generator[0];
  assert.match(prompt, /<paths>\n\{.*\}\n<\/paths>/s, "the prompt holds a paths block");
  assert.doesNotMatch(prompt, /current-batch\.json|test-state\.json/, "no legacy flat file is named");
  assert.equal(opts.schema.type, "object", "the agent is given a result schema");
  assert.ok(opts.schema.required.includes("pb_key"), "the schema asks for the pb key");
  assert.equal(keyInPrompt(prompt), "design-gallery.design-ux-gallery-generator.-.r1.a1", "the prompt names the pinned key");
  assert.deepEqual(result.result, returned, "the matching result is taken as the stage result");
});

test("a stage return that does not match the schema is asked again and is not passed on as a result", async (t) => {
  const mismatch = { pb_key: "design-domain.explorer.wrong-key", ambiguity: "", notes: "", commit_subject: "", files_changed: "none" };
  const matchingBody = { ambiguity: "", notes: "domain explored", commit_subject: "design: explore domain", files_changed: [] };
  let asked = 0;
  const agent = async (prompt, opts) => {
    if (opts.agentType === RUNNER) return standIn()(prompt, opts);
    asked += 1;
    if (asked === 1) return mismatch;
    return { pb_key: keyInPrompt(prompt), ...matchingBody };
  };
  const built = builtFromSources(t, ["design-domain"]);

  const { calls, result } = await runScript(join(built, "design-domain.js"), { args: ARGS, agent });

  const explorerCalls = calls.filter(({ opts }) => opts.agentType === STAGE_AGENTS["design-domain"]);
  assert.equal(explorerCalls.length, 2, "design-ux-explorer is asked again after a return that does not match the schema");
  const matching = { pb_key: keyInPrompt(explorerCalls[1].prompt), ...matchingBody };
  assert.deepEqual(result.result, matching, "the stage result is the matching return of the second ask");
});

test("a design-domain second invalid return stops the stage with step-failed and no stage finish", async (t) => {
  const mismatch = { pb_key: "design-domain.explorer.wrong-key", ambiguity: "", notes: "", commit_subject: "", files_changed: "none" };
  const finished = JSON.stringify({ ok: true, finished: true, committed: true });
  const agent = async (prompt, opts) =>
    opts.agentType === RUNNER ? { pb_key: keyInPrompt(prompt), cli_exit_code: 0, cli_output: finished } : { ...mismatch };

  const built = builtFromSources(t, ["design-domain"]);

  const { calls, result } = await runScript(join(built, "design-domain.js"), { args: ARGS, agent });

  const explorerCalls = calls.filter(({ opts }) => opts.agentType === STAGE_AGENTS["design-domain"]);
  const commands = calls.filter(({ opts }) => opts.agentType === RUNNER).map(({ prompt }) => prompt).join("\n");
  assert.equal(explorerCalls.length, 2, "design-ux-explorer is asked exactly twice");
  assert.match(commands, /pb\.mjs'? stage stop step-failed /, "the stage records a step-failed stop");
  assert.doesNotMatch(commands, /pb\.mjs'? checkpoint /, "no checkpoint command is given for an invalid return");
  assert.doesNotMatch(commands, /pb\.mjs'? stage finish/, "the stage is not finished");
  assert.equal(result.stopReason, "step-failed", "the stage reports the stop");
  assert.equal(result.result, undefined, "no invalid return is passed on as the result");
});

// The named stages as the real bundler builds them from today's sources, in a temp root that links only what they inline,
// so nothing in the repo is written. Returns the folder of the built scripts.
function builtFromSources(t, stages) {
  const repo = fileURLToPath(new URL("../../", import.meta.url));
  const root = mkdtempSync(join(tmpdir(), "pb-design-stages-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "workflows-src", "stages"), { recursive: true });
  mkdirSync(join(root, "contracts"));
  const linked = ["shared-node", "contracts/schemas", "workflows-src/shared", ...stages.map((stage) => `workflows-src/stages/${stage}.mjs`)];
  for (const path of linked) symlinkSync(join(repo, path), join(root, path));
  execFileSync(process.execPath, [join(repo, "scripts", "build-workflows.mjs"), "--root", root, "--src", join(root, "workflows-src"), "--out", join(root, "out")]);
  return join(root, "out");
}

test("design-build and design-gallery second invalid return stop with step-failed and no stage finish", async (t) => {
  const finished = JSON.stringify({ ok: true, finished: true, committed: true });

  const stages = ["design-build", "design-gallery"];
  const built = builtFromSources(t, stages);

  for (const stage of stages) {
    const mismatch = { pb_key: `${stage}.wrong-key`, ambiguity: "", notes: "", commit_subject: "", files_changed: "none" };
    const agent = async (prompt, opts) =>
      opts.agentType === RUNNER ? { pb_key: keyInPrompt(prompt), cli_exit_code: 0, cli_output: finished } : { ...mismatch };

    const { calls, result } = await runScript(join(built, `${stage}.js`), { args: ARGS, agent });

    const stageCalls = calls.filter(({ opts }) => opts.agentType === STAGE_AGENTS[stage]);
    const commands = calls.filter(({ opts }) => opts.agentType === RUNNER).map(({ prompt }) => prompt).join("\n");
    assert.equal(stageCalls.length, 2, `${stage}: the agent is asked exactly twice`);
    assert.match(commands, /pb\.mjs'? stage stop step-failed /, `${stage}: the stage records a step-failed stop`);
    assert.doesNotMatch(commands, /pb\.mjs'? checkpoint /, `${stage}: no checkpoint command is given for an invalid return`);
    assert.doesNotMatch(commands, /pb\.mjs'? stage finish/, `${stage}: the stage is not finished`);
    assert.equal(result.stopReason, "step-failed", `${stage}: the stage reports the stop`);
    assert.equal(result.result, undefined, `${stage}: no invalid return is passed on as the result`);
  }
});

test("a design agent that returns null on both asks stops the stage with step-failed and no stage finish", async (t) => {
  const finished = JSON.stringify({ ok: true, finished: true, committed: true });
  const agent = async (prompt, opts) =>
    opts.agentType === RUNNER ? { pb_key: keyInPrompt(prompt), cli_exit_code: 0, cli_output: finished } : null;

  const built = builtFromSources(t, ["design-domain"]);

  const { calls, result } = await runScript(join(built, "design-domain.js"), { args: ARGS, agent });

  const explorerCalls = calls.filter(({ opts }) => opts.agentType === STAGE_AGENTS["design-domain"]);
  const commands = calls.filter(({ opts }) => opts.agentType === RUNNER).map(({ prompt }) => prompt).join("\n");
  assert.equal(explorerCalls.length, 2, "design-ux-explorer is asked exactly twice");
  assert.match(commands, /pb\.mjs'? stage stop step-failed /, "the stage records a step-failed stop");
  assert.doesNotMatch(commands, /pb\.mjs'? checkpoint /, "no checkpoint command is given for a lost agent");
  assert.doesNotMatch(commands, /pb\.mjs'? stage finish/, "the stage is not finished");
  assert.equal(result.stopReason, "step-failed", "the stage reports the stop");
  assert.equal(result.result, undefined, "nothing is passed on as the result");
});

test("the args pb hands a design stage hold the exploration's name, outputPath, stateDir and openingAnswers", async (t) => {
  const repo = mkdtempSync(join(tmpdir(), "pb-design-args-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo });
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "start");
  git("checkout", "-q", "-b", "design/booking");
  mkdirSync(join(repo, ".pairingbuddy"));
  writeFileSync(join(repo, ".pairingbuddy", "task.json"), JSON.stringify(TASK));
  execFileSync(process.execPath, [join(ROOT, "cli", "pb.mjs"), "run", "open", "--kind", "design"], { cwd: repo });
  const exploration = {
    name: "horizon",
    outputPath: "design-system/explorations/horizon",
    stateDir: ".pairingbuddy/design-ux-booking",
    openingAnswers: { audience: "physiotherapists", mood: "calm" },
  };

  assertAllowed(await runGate(stageCall(repo, "design-domain", { ...ARGS, pluginRoot: ROOT, ...exploration })));
  const handed = stageArgs(readLedger(join(repo, ".pairingbuddy", "run", "task", "ledger.json")), repo, ROOT);

  const { name, outputPath, stateDir, openingAnswers } = handed;
  assert.deepEqual({ name, outputPath, stateDir, openingAnswers }, exploration, "pb hands the stage the values its start named");
});

test("the paths block holds pb's exploration values as exploration_name, output_path, state_dir and opening_answers when the session relays different ones", async (t) => {
  const handed = {
    name: "horizon",
    outputPath: "design-system/explorations/horizon",
    stateDir: ".pairingbuddy/design-ux-booking",
    openingAnswers: { audience: "physiotherapists", mood: "calm" },
  };
  const relayed = {
    name: "relayed",
    outputPath: "design-system/explorations/relayed",
    stateDir: ".pairingbuddy/design-ux-relayed",
    openingAnswers: { audience: "nobody", mood: "loud" },
  };
  const built = builtFromSources(t, ["design-domain"]);

  const { calls } = await runScript(join(built, "design-domain.js"), { args: { ...ARGS, ...relayed }, pbArgs: { ...ARGS, ...handed }, agent: standIn() });

  const { prompt } = calls.find(({ opts }) => opts.agentType === STAGE_AGENTS["design-domain"]);
  const { exploration_name, output_path, state_dir, opening_answers } = JSON.parse(prompt.match(/<paths>\n(.*)\n<\/paths>/)[1]);
  assert.deepEqual(
    { exploration_name, output_path, state_dir, opening_answers },
    { exploration_name: handed.name, output_path: handed.outputPath, state_dir: handed.stateDir, opening_answers: handed.openingAnswers },
    "the agent reads what pb handed, not what the session relayed",
  );
});

test("a restart of a design stage that names no exploration keeps the previous attempt's name, outputPath, stateDir and openingAnswers", async (t) => {
  const repo = mkdtempSync(join(tmpdir(), "pb-design-restart-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo });
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "start");
  git("checkout", "-q", "-b", "design/booking");
  mkdirSync(join(repo, ".pairingbuddy"));
  writeFileSync(join(repo, ".pairingbuddy", "task.json"), JSON.stringify(TASK));
  const pb = (...args) => execFileSync(process.execPath, [join(ROOT, "cli", "pb.mjs"), ...args], { cwd: repo });
  pb("run", "open", "--kind", "design");
  const exploration = {
    name: "horizon",
    outputPath: "design-system/explorations/horizon",
    stateDir: ".pairingbuddy/design-ux-booking",
    openingAnswers: { audience: "physiotherapists", mood: "calm" },
  };
  assertAllowed(await runGate(stageCall(repo, "design-domain", { ...ARGS, pluginRoot: ROOT, ...exploration })));
  pb("stage", "fail");

  assertAllowed(await runGate(stageCall(repo, "design-domain", { ...ARGS, pluginRoot: ROOT })));
  const handed = stageArgs(readLedger(join(repo, ".pairingbuddy", "run", "task", "ledger.json")), repo, ROOT);

  const { attempt, name, outputPath, stateDir, openingAnswers } = handed;
  assert.equal(attempt, 2, "the restart is the stage's next attempt");
  assert.deepEqual({ name, outputPath, stateDir, openingAnswers }, exploration, "pb hands the restart the values the previous attempt's start named");
});
