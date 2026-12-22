import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { blockOf, runScript, keyInPrompt } from "./harness.mjs";
import { readLabel } from "../../shared-node/labels.mjs";

// Task 48: the per-cycle refactor of the built code-tdd stage, for new_feature only. the light review finds and refactor-* fix,
// and each fix group goes through pb checkpoint --step refactor. The agents are recording stand-ins, and a runner
// stand-in answers the way the runner relays the CLI.
const STAGE = fileURLToPath(new URL("../../workflows/code-tdd.js", import.meta.url));
const PLUGIN_ROOT = "/plugins/pairingbuddy";
const PB = `node ${PLUGIN_ROOT}/cli/pb.mjs`;
const ARGS = { attempt: 1, pluginRoot: PLUGIN_ROOT, task: { description: "add a discount" } };
const SCENARIOS_PATH = ".pairingbuddy/run/task/artifacts/code-scenarios.enumerate-scenarios-and-test-cases.-.r1.a1.json";
const MAX_AGENTS = JSON.parse(readFileSync(new URL("../../contracts/stages.json", import.meta.url), "utf8")).stageMaxAgents["code-tdd"];
const RUNNER = "pairingbuddy:runner";
const PLACEHOLDERS = "pairingbuddy:create-test-placeholders";
const LENS = "pairingbuddy:lens";
const FIX_TESTS = "pairingbuddy:refactor-tests";
const FIX_CODE = "pairingbuddy:refactor-code";
const COVERAGE = "pairingbuddy:verify-test-coverage";

const row = (test_id) => ({ test_id, test_case_id: "c", scenario_id: "s", runner_id: "pytest", test_file: "tests/test_a.py", test_function: `test_${test_id}` });
const commandsOf = ({ prompt }) => blockOf(prompt, "commands").split("\n").map((line) => line.replace(`${PB} `, ""));
const isRunner = ({ opts }) => opts.agentType === RUNNER;
const pbKeyOf = ({ prompt }) => keyInPrompt(prompt);
const lensFinding = (focus) => ({ focus, rule: "r", severity: "medium", kind: "fix-here", claim: `a ${focus} claim`, where: focus === "code-smell" ? "shared-node/a.mjs:1" : "tests/js/a.test.mjs:1" });
const lensReturn = (pb_key, ...focuses) => ({ pb_key, ambiguity: null, focus_changes: [], findings: focuses.map(lensFinding) });

const accepted = { cli_exit_code: 0, cli_output: "{\"ok\":true}" };
const refused = (text) => ({ cli_exit_code: 1, cli_output: `pb: ${text}` });
// The cycle's snapshot rides in its GREEN checkpoint's runner call, after the checkpoint: pb answers both.
const takesSnapshot = (commands) => commands.at(-1).startsWith("snapshot");
const snapshotAnswer = (answer) => ({ cli_exit_code: 0, cli_output: `{"ok":true}\n${JSON.stringify(answer)}` });
const stateOutput = (over) => JSON.stringify({ ok: true, taskType: "new_feature", scenarios: SCENARIOS_PATH, tests: null, red: [], green: [], covered: [], ...over });

function standIn({ tests = [row("t1")], state = {}, runner = () => undefined, worker = () => undefined } = {}) {
  return async (prompt, opts) => {
    const pb_key = keyInPrompt(prompt);
    if (opts.agentType === RUNNER) {
      const commands = commandsOf({ prompt });
      const override = runner(commands, pb_key);
      if (override !== undefined) return override === null ? null : { pb_key, ...override };
      if (takesSnapshot(commands)) return { pb_key, ...snapshotAnswer({ ok: true, paths: ["CLAUDE.md"] }) };
      return { pb_key, ...(commands[0] === "tdd state" ? { cli_exit_code: 0, cli_output: stateOutput({ testRunners: { node: { test_directory: "tests/js", file_pattern: "*.test.mjs" } }, ...state }) } : accepted) };
    }
    const override = worker(opts.agentType, pb_key, prompt);
    if (override !== undefined) return override;
    if (opts.agentType === LENS) return lensReturn(pb_key, "test-quality", "code-smell");
    if (opts.agentType === "pairingbuddy:implement-tests" || opts.agentType === "pairingbuddy:implement-code") return { pb_key, ambiguity: "", commit_subject: "x", files_changed: [opts.agentType.endsWith("tests") ? "tests/js/a.test.mjs" : "shared-node/a.mjs"] };
    if (opts.agentType === COVERAGE) return { pb_key, ambiguity: "", status: "complete", scenarios_covered: 1, scenarios_total: 1, test_cases_covered: 1, test_cases_total: 1, gaps: [] };
    return { pb_key, ambiguity: "", commit_subject: "x", files_changed: [], ...(opts.agentType === PLACEHOLDERS ? { tests } : {}) };
  };
}

const runStage = (options, args = ARGS) => runScript(STAGE, { args, agent: standIn(options) });

const stepsOf = (calls) => calls.map((call) => (isRunner(call) ? commandsOf(call).join(" && ") : `${call.opts.agentType.replace("pairingbuddy:", "")} ${pbKeyOf(call)}`));
const callsOf = (calls, agentType) => calls.filter(({ opts }) => opts.agentType === agentType);

const refactorSteps = (id, round = 1) => [
  `lens code-tdd.lens.${id}.r${round}.a1`,
  `refactor-tests code-tdd.refactor-tests.${id}.r${round}.a1`,
  `checkpoint --step refactor --from code-tdd.refactor-tests.${id}.r${round}.a1`,
  `refactor-code code-tdd.refactor-code.${id}.r${round}.a1`,
  `checkpoint --step refactor --from code-tdd.refactor-code.${id}.r${round}.a1`,
];

const cycleSteps = (id) => [
  `implement-tests code-tdd.implement-tests.${id}.r1.a1`,
  `checkpoint --step red --from code-tdd.implement-tests.${id}.r1.a1`,
  `implement-code code-tdd.implement-code.${id}.r1.a1`,
  `checkpoint --step green --from code-tdd.implement-code.${id}.r1.a1 && snapshot --cycle ${id}`,
  ...refactorSteps(id),
];

test("code-tdd-new-feature-refactors-after-each-green-tests-first-then-code", async () => {
  const { calls, result } = await runStage({ tests: [row("t1"), row("t2")] });

  assert.deepEqual(stepsOf(calls).slice(3), [
    ...cycleSteps("t1"),
    ...cycleSteps("t2"),
    "verify-test-coverage code-tdd.verify-test-coverage.-.r1.a1",
    "stage finish",
  ]);
  assert.equal(result.stopReason, null);
});

// The snapshot once ran as a runner of its own right after the GREEN checkpoint's: pb runs the same commands, in the same
// order, so it keeps the same records, and the cycle spends one agent fewer.
test("code-tdd-the-cycle-snapshot-rides-in-the-green-checkpoint-call: the same commands in order, one runner fewer per cycle", async () => {
  const { calls } = await runStage({ tests: [row("t1"), row("t2")] });

  const runners = calls.filter(isRunner);
  const pbCommands = runners.flatMap(commandsOf);
  const oldFlow = ["tdd state", "checkpoint --step placeholders --from code-tdd.create-test-placeholders.-.r1.a1", ...["t1", "t2"].flatMap((id) => [
    `checkpoint --step red --from code-tdd.implement-tests.${id}.r1.a1`,
    `checkpoint --step green --from code-tdd.implement-code.${id}.r1.a1`,
    `snapshot --cycle ${id}`,
    `checkpoint --step refactor --from code-tdd.refactor-tests.${id}.r1.a1`,
    `checkpoint --step refactor --from code-tdd.refactor-code.${id}.r1.a1`,
  ]), "stage finish"];
  assert.deepEqual(pbCommands, oldFlow);
  assert.equal(runners.length, oldFlow.length - 2, "one runner fewer per cycle");
  const green = runners.find((call) => takesSnapshot(commandsOf(call)));
  assert.equal(readLabel(green.opts.label).phase, "GREEN", "the call is GREEN's");
  assert.equal(readLabel(green.opts.label).item, "t1");
});

test("code-tdd-a-snapshot-pb-refused-after-an-accepted-green-skips-the-review: no review, no second GREEN, no stop", async () => {
  const { calls, result } = await runStage({ runner: (commands) => (takesSnapshot(commands) ? { cli_exit_code: 1, cli_output: "{\"ok\":true}\npb: no open unit, so there is no subject to snapshot" } : undefined) });

  assert.equal(result.stopReason, null);
  assert.equal(callsOf(calls, LENS).length, 0, "no review without its snapshot");
  assert.equal(callsOf(calls, "pairingbuddy:implement-code").length, 1, "the accepted GREEN is not tried again");
  assert.deepEqual(commandsOf(calls.at(-1)), ["stage finish"]);
});

test("code-tdd-a-green-call-cut-off-before-its-snapshot-runs-the-snapshot-again-and-the-review-reads-it", async () => {
  let cut = true;
  const { calls, result } = await runStage({
    runner: (commands) => {
      if (!takesSnapshot(commands) || commands.length !== 2 || !cut) return undefined;
      cut = false;
      return { cli_exit_code: 0, cli_output: "", pb_ran: 1, pb_docs: [{ ok: true }] };
    },
  });

  const again = calls.filter(isRunner).map(commandsOf).filter((commands) => commands.length === 1 && commands[0].startsWith("snapshot"));
  assert.deepEqual(again, [["snapshot --cycle t1"]], "only the snapshot runs again");
  assert.deepEqual(blockOf(callsOf(calls, LENS)[0].prompt, "corpus").split("\n").map((line) => JSON.parse(line)), ["CLAUDE.md"]);
  assert.equal(callsOf(calls, "pairingbuddy:implement-code").length, 1);
  assert.equal(result.stopReason, null);
});

for (const [name, taskType] of [["bug_fix", "bug_fix"], ["a state with no task type", undefined]]) {
  test(`code-tdd-${name.replaceAll(" ", "-")}-has-no-per-cycle-refactor`, async () => {
    const { calls, result } = await runStage({ state: { taskType } });

    for (const agentType of [LENS, FIX_TESTS, FIX_CODE]) assert.equal(callsOf(calls, agentType).length, 0, agentType);
    assert.equal(calls.some((call) => isRunner(call) && commandsOf(call).some((command) => command.startsWith("snapshot"))), false);
    assert.equal(calls.some(({ prompt }) => prompt.includes("--step refactor")), false);
    assert.deepEqual(result.lightReviews, []);
    assert.equal(result.stopReason, null);
  });
}

for (const tests of [[row("t1")], [row("t1"), row("t2")]]) {
  test(`code-tdd-a-review-that-finds-nothing-spawns-no-fixer-and-no-checkpoint (${tests.length} tests)`, async () => {
    const { calls, result } = await runStage({ tests, worker: (agentType, pb_key) => (agentType === LENS ? lensReturn(pb_key) : undefined) });

    assert.equal(callsOf(calls, LENS).length, tests.length, "one review per cycle");
    assert.equal(callsOf(calls, FIX_TESTS).length + callsOf(calls, FIX_CODE).length, 0, "no fixer is spawned");
    assert.equal(calls.some(({ prompt }) => prompt.includes("--step refactor")), false, "nothing is checkpointed");
    assert.equal(callsOf(calls, "pairingbuddy:implement-tests").length, tests.length, "every test's RED still runs");
    assert.equal(result.stopReason, null);
  });
}

for (const [focus, spawned, skipped] of [["code-smell", FIX_CODE, FIX_TESTS], ["test-quality", FIX_TESTS, FIX_CODE]]) {
  test(`code-tdd-only-the-side-with-findings-gets-a-fixer (${focus})`, async () => {
    const { calls } = await runStage({ worker: (agentType, pb_key) => (agentType === LENS ? lensReturn(pb_key, focus) : undefined) });

    assert.equal(callsOf(calls, skipped).length, 0, `${skipped} is not spawned`);
    assert.equal(callsOf(calls, spawned).length, 1, `${spawned} is spawned`);
    assert.equal(calls.some(({ prompt }) => prompt.includes(`--step refactor --from ${skipped.replace("pairingbuddy:", "code-tdd.")}`)), false, `${skipped} has no checkpoint`);
  });
}

test("code-tdd-refactor-labels-carry-the-refactor-phase-and-the-cycle", async () => {
  const { calls } = await runStage();

  const labels = calls.filter(({ opts }) => /^pb1 code-tdd REFACTOR/.test(opts.label)).map(({ opts }) => opts.label);
  assert.ok(labels.includes("pb1 code-tdd REFACTOR lens t1 r1"), labels.join("\n"));
  assert.ok(labels.includes("pb1 code-tdd REFACTOR refactor-tests t1 r1"), labels.join("\n"));
  assert.ok(labels.includes("pb1 code-tdd REFACTOR refactor-code t1 r1"), labels.join("\n"));
  const checkpoint = calls.find((call) => isRunner(call) && commandsOf(call)[0].startsWith("checkpoint --step refactor"));
  assert.equal(readLabel(checkpoint.opts.label).phase, "REFACTOR", "the refactor checkpoint runner is labelled REFACTOR");
  assert.equal(readLabel(checkpoint.opts.label).role, "runner");
  for (const { opts } of calls) assert.equal(readLabel(opts.label).unknown, false, opts.label);
  const keys = calls.map(pbKeyOf);
  assert.equal(new Set(keys).size, keys.length, keys.join("\n"));
});

test("code-tdd-each-refactor-fixer-gets-its-paths-and-a-findings-block", async () => {
  const { calls } = await runStage();
  // The list as pb resolves it now, every declared rename applied (pb writes it after each step).
  const tests = ".pairingbuddy/run/task/tests-now.json";
  const shared = { test_config: ".pairingbuddy/test-config.json", human_guidance: ".pairingbuddy/human-guidance.json" };

  for (const agentType of [FIX_TESTS, FIX_CODE]) {
    const { prompt } = callsOf(calls, agentType)[0];
    assert.deepEqual(JSON.parse(blockOf(prompt, "paths")), { tests, subject_diff: ".pairingbuddy/run/subject.diff", ...shared }, agentType);
    assert.equal(blockOf(prompt, "test_id"), "t1", agentType);
    assert.equal(JSON.parse(blockOf(prompt, "findings")).length, 1, agentType);
  }
});

// A lab run's refactor-tests fixed "the file mixes two import styles" by rewriting the older test, not the new line it
// was about, and the safety net then spent two fixes putting the older test back.
test("code-tdd-each-refactor-fixer-is-held-to-the-cycle-s-own-lines", async () => {
  const { calls } = await runStage();

  for (const agentType of [FIX_TESTS, FIX_CODE]) {
    const { prompt } = callsOf(calls, agentType)[0];
    assert.match(prompt, /Change only what this cycle wrote/, agentType);
    assert.match(prompt, /Leave every other test and every older line as it is, even in the same file, unless a finding's where points at that very test or line/, agentType);
    assert.match(prompt, /change the new lines to match the older ones/, agentType);
  }
});

// A finding the fixer cannot fix in its own files (a code fix a test pins, say) is its to name, not to force: pb leaves
// the findings as is when a fixer says so twice.
test("code-tdd-each-refactor-fixer-is-told-to-name-a-blocker-in-ambiguity-and-change-nothing-for-it", async () => {
  const { calls } = await runStage();

  for (const agentType of [FIX_TESTS, FIX_CODE]) {
    const { prompt } = callsOf(calls, agentType)[0];
    assert.match(prompt, /If a finding cannot be fixed without a change only another step may make, leave it, change nothing for it, and say what blocks it in ambiguity/, agentType);
  }
});

for (const [name, schemaFile, agentType] of [
  ["refactor-tests", "refactor-tests-result", FIX_TESTS],
  ["refactor-code", "refactor-code-result", FIX_CODE],
]) {
  test(`code-tdd-${name}-schema-is-the-contract-with-the-key-in-the-prompt`, async () => {
    const { calls } = await runStage();
    const contract = JSON.parse(readFileSync(new URL(`../../contracts/schemas/${schemaFile}.schema.json`, import.meta.url), "utf8"));
    const [call] = callsOf(calls, agentType);

    const { schema } = call.opts;
    assert.deepEqual(schema, contract);
  });
}

// ---------- low findings wait for the safety net ----------

// Each finding at its own line, so no two are the same finding said twice.
const graded = (pb_key, ...pairs) => ({ pb_key, ambiguity: null, focus_changes: [], findings: pairs.map(([focus, severity], i) => ({ ...lensFinding(focus), where: lensFinding(focus).where.replace(/:1$/, `:${i + 1}`), severity, claim: `a ${severity} ${focus} claim` })) });

test("code-tdd-a-review-whose-findings-are-all-low-runs-no-fixer-and-records-them-as-deferred", async () => {
  const { calls, result } = await runStage({ worker: (agentType, pb_key) => (agentType === LENS ? graded(pb_key, ["test-quality", "low"], ["code-smell", "low"]) : undefined) });

  assert.equal(callsOf(calls, FIX_TESTS).length + callsOf(calls, FIX_CODE).length, 0, "no fixer is spawned");
  assert.equal(calls.some(({ prompt }) => prompt.includes("--step refactor")), false, "nothing is checkpointed");
  assert.deepEqual(result.lightReviews, [{ item: "t1", focuses: ["code-smell", "test-quality"], findings: 2, deferred: 2 }]);
  assert.equal(result.stopReason, null);
});

for (const [side, medium, fixer, waits] of [["tests", "test-quality", FIX_TESTS, FIX_CODE], ["code", "code-smell", FIX_CODE, FIX_TESTS]]) {
  test(`code-tdd-a-medium-finding-still-sends-its-side-to-the-fixer-in-the-cycle (${side})`, async () => {
    const low = medium === "code-smell" ? "test-quality" : "code-smell";
    const { calls, result } = await runStage({ worker: (agentType, pb_key) => (agentType === LENS ? graded(pb_key, [medium, "medium"], [medium, "low"], [low, "low"]) : undefined) });

    const fixers = callsOf(calls, fixer);
    assert.equal(fixers.length, 1, `${fixer} runs`);
    assert.deepEqual(JSON.parse(blockOf(fixers[0].prompt, "findings")).map(({ severity }) => severity), ["medium", "low"], "with its side's low finding too");
    assert.equal(callsOf(calls, waits).length, 0, `${waits} waits: its side is all low`);
    assert.equal(result.lightReviews[0].deferred, 1);
  });
}

// ---------- a refused fix group ----------

test("code-tdd-a-refused-refactor-goes-back-to-a-new-fixer-at-the-next-round", async () => {
  let refusals = 1;
  const { calls, result } = await runStage({
    runner: ([command]) => {
      if (!command.startsWith("checkpoint --step refactor --from code-tdd.refactor-code") || refusals === 0) return undefined;
      refusals -= 1;
      return refused("the tests failed, so nothing was committed: exit codes 1");
    },
  });

  const fixers = callsOf(calls, FIX_CODE);
  assert.deepEqual(fixers.map(pbKeyOf), ["code-tdd.refactor-code.t1.r1.a1", "code-tdd.refactor-code.t1.r2.a1"]);
  assert.match(blockOf(fixers[1].prompt, "previous_refusal"), /the tests failed/);
  assert.equal(callsOf(calls, LENS).length, 1, "the review's findings stand");
  assert.equal(result.stopReason, null);
});

test("code-tdd-a-refactor-that-keeps-breaking-the-tests-stops-within-its-bound", async () => {
  const { calls, result } = await runStage({ tests: [row("t1"), row("t2")], runner: ([command]) => (command.startsWith("checkpoint --step refactor") ? refused("the tests failed") : undefined) });

  assert.equal(callsOf(calls, FIX_TESTS).length, 3, "three tries");
  assert.equal(result.stopReason, "step-failed");
  assert.deepEqual(commandsOf(calls.at(-1)), ["stage stop step-failed"]);
  assert.equal(calls.some(({ prompt }) => prompt.includes("<test_id>\nt2\n")), false, "the next test does not start");
});

test("code-tdd-a-refactor-the-cli-stopped-is-not-retried", async () => {
  const { calls, result } = await runStage({ runner: ([command]) => (command.startsWith("checkpoint --step refactor") ? refused("the run stopped: the commit could not be signed") : undefined) });

  assert.equal(callsOf(calls, FIX_TESTS).length, 1);
  assert.equal(result.stopReason, "run-stopped");
});

// ---------- what a cycle refactors ----------

test("code-tdd-a-covered-test-has-no-green-so-no-refactor", async () => {
  const covered = JSON.stringify({ ok: true, outcome: "covered" });
  const { calls } = await runStage({ tests: [row("t1"), row("t2")], runner: ([command]) => (command.startsWith("checkpoint --step red --from code-tdd.implement-tests.t2") ? { cli_exit_code: 0, cli_output: covered } : undefined) });

  assert.deepEqual(callsOf(calls, LENS).map(pbKeyOf), ["code-tdd.lens.t1.r1.a1"]);
});

test("code-tdd-a-re-run-does-not-refactor-a-cycle-whose-green-was-already-done", async () => {
  const { calls } = await runStage({ tests: [row("t1"), row("t2")], state: { red: ["t1", "t2"], green: ["t1"] } }, { ...ARGS, attempt: 2 });

  assert.deepEqual(callsOf(calls, LENS).map(pbKeyOf), ["code-tdd.lens.t2.r1.a2"]);
});

// ---------- the spawn cap ----------

const noFindings = (agentType, pb_key) => (agentType === LENS ? lensReturn(pb_key) : undefined);
for (const [name, worker, spawned] of [["a review with findings", undefined, FIX_CODE], ["a review with no findings", noFindings, LENS]]) {
  test(`code-tdd-refactor-spawns-count-against-the-cap (${name})`, async () => {
    const { calls, result } = await runStage({ tests: Array.from({ length: MAX_AGENTS }, (_, i) => row(`t${i}`)), worker });

    assert.equal(calls.length, MAX_AGENTS);
    assert.deepEqual(commandsOf(calls.at(-1)), ["stage stop agent-budget"]);
    assert.equal(result.stopReason, "agent-budget");
    assert.ok(callsOf(calls, spawned).length > 0, `${spawned} was spawned before the cap`);
  });
}

// Task 82: light review replaces identify-* on new paths. Placeholders: each body fails with a not-implemented message until implement-tests writes the real test.
test("code-tdd-light-review-runs-snapshot-then-one-sonnet-lens-then-fixers", async () => {
  const { calls } = await runStage();

  const lensCalls = callsOf(calls, LENS);
  assert.equal(lensCalls.length, 1);
  assert.equal(lensCalls[0].opts.model, "sonnet");
  for (const agentType of ["pairingbuddy:identify-test-issues", "pairingbuddy:identify-code-issues"]) assert.equal(callsOf(calls, agentType).length, 0, agentType);
  assert.equal(calls.some(({ opts }) => /refuter/.test(opts.agentType)), false);
});

const swap = [
  { change: "drop", focus: "test-quality", reason: "no test smell here" },
  { change: "drop", focus: "code-smell", reason: "no code smell here" },
  { change: "add", focus: "test-level", reason: "the test sits at the wrong level" },
  { change: "add", focus: "design-fit", reason: "the code drifts from the design" },
];
test("code-tdd-light-review-findings-split-tests-first (test-level and design-fit)", async () => {
  const { calls } = await runStage({ worker: (agentType, pb_key) => (agentType === LENS ? { ...lensReturn(pb_key, "test-level", "design-fit"), focus_changes: swap } : undefined) });

  const [fixTests] = callsOf(calls, FIX_TESTS);
  const [fixCode] = callsOf(calls, FIX_CODE);
  assert.deepEqual(JSON.parse(blockOf(fixTests.prompt, "findings")).map(({ focus }) => focus), ["test-level"]);
  assert.deepEqual(JSON.parse(blockOf(fixCode.prompt, "findings")).map(({ focus }) => focus), ["design-fit"]);
  assert.ok(calls.indexOf(fixTests) < calls.indexOf(fixCode), "refactor-tests is spawned first");
});

test("code-tdd-light-review-at-most-two-focuses-per-cycle", async () => {
  const adds = { change: "add", focus: "design-fit", reason: "the code drifts from the design" };
  const { calls, result } = await runStage({ worker: (agentType, pb_key) => (agentType === LENS ? { ...lensReturn(pb_key, "test-quality", "code-smell", "design-fit"), focus_changes: [adds] } : undefined) });

  const [lens] = callsOf(calls, LENS);
  assert.deepEqual(JSON.parse(blockOf(lens.prompt, "focuses")).map(({ name }) => name).sort(), ["code-smell", "test-quality"], "the lens is asked for the two rule focuses");
  for (const { prompt } of [...callsOf(calls, FIX_TESTS), ...callsOf(calls, FIX_CODE)]) assert.equal(prompt.includes("a design-fit claim"), false, "the third focus's finding reaches no fixer");
  assert.deepEqual([...result.lightReviews[0].focuses].sort(), ["code-smell", "test-quality"]);
  assert.equal(result.lightReviews[0].findings, 2);
});

test("code-tdd-light-review-changed-files-union-red-green", async () => {
  const subjectOf = ({ calls }) => JSON.parse(blockOf(callsOf(calls, LENS)[0].prompt, "subject")).files_changed;

  const full = await runStage();
  const rerun = await runStage({ state: { red: ["t1"] } }, { ...ARGS, attempt: 2 });

  assert.deepEqual(subjectOf(full).sort(), ["shared-node/a.mjs", "tests/js/a.test.mjs"]);
  assert.deepEqual(subjectOf(rerun), ["shared-node/a.mjs"]);
});

// A cycle's light review is pb's own extra look: one that never covers its cycle leaves the cycle unreviewed, and the
// safety net reviews the whole task anyway, so the build goes on.
test("code-tdd-light-review-uncovered-reviewer-retried-then-goes-on", async () => {
  let spawned = 0;
  const once = await runStage({ worker: (agentType) => (agentType === LENS && ++spawned === 1 ? null : undefined) });
  const always = await runStage({ worker: (agentType) => (agentType === LENS ? null : undefined) });

  assert.deepEqual(callsOf(once.calls, LENS).map(pbKeyOf), ["code-tdd.lens.t1.r1.a1", "code-tdd.lens.t1.r2.a1"]);
  assert.equal(once.result.stopReason, null);
  assert.equal(callsOf(always.calls, LENS).length, 3);
  assert.equal(always.result.stopReason, null);
  assert.deepEqual(commandsOf(always.calls.at(-1)), ["stage finish"]);
});

// pb's own snapshot answer with no usable path list skips that cycle's light review: asking pb again gives the same answer.
test("code-tdd-light-review-snapshot-with-no-usable-paths-skips-the-review", async () => {
  for (const answer of [{ ok: true, paths: [1] }, { ok: true }]) {
    const { calls, result } = await runStage({ runner: (commands) => (takesSnapshot(commands) ? snapshotAnswer(answer) : undefined) });

    assert.equal(calls.filter((call) => isRunner(call) && commandsOf(call).some((command) => command.startsWith("snapshot"))).length, 1, "pb is not asked again");
    assert.equal(callsOf(calls, LENS).length, 0, "no lens runs without a corpus");
    assert.equal(result.stopReason, null);
  }
});

test("code-tdd-light-review-stage-return-record-per-cycle", async () => {
  const threeFindings = (agentType, pb_key) => {
    if (agentType !== LENS) return undefined;
    const base = lensReturn(pb_key, "test-quality", "code-smell", "code-smell");
    base.findings[2] = { ...base.findings[2], claim: "a second code-smell claim", where: "shared-node/b.mjs:2" };
    return base;
  };

  const { result } = await runStage({ tests: [row("t1"), row("t2")], worker: threeFindings });

  const record = (item) => ({ item, focuses: ["code-smell", "test-quality"], findings: 3 });
  assert.deepEqual(result.lightReviews, [record("t1"), record("t2")]);
});

test("built-code-tdd-has-no-identify-reference", () => {
  const built = readFileSync(STAGE, "utf8");

  assert.doesNotMatch(built, /pairingbuddy:identify-(test|code)-issues/, "the built stage names no identify agent");
});

// The light review reads the cycle's own RED and GREEN, not the task so far.
test("code-tdd-light-review-snapshot-is-the-cycle-s-own", async () => {
  const { calls } = await runStage();

  const green = calls.find((call) => isRunner(call) && takesSnapshot(commandsOf(call)));
  assert.equal(commandsOf(green).at(-1), "snapshot --cycle t1");
});

test("code-tdd-light-review-gets-the-pieces-of-a-cycle-too-big-for-one-read", async () => {
  const pieces = [".pairingbuddy/run/subject/piece-01.diff", ".pairingbuddy/run/subject/piece-02.diff"];
  const { calls } = await runStage({ runner: (commands) => (takesSnapshot(commands) ? snapshotAnswer({ ok: true, paths: ["CLAUDE.md"], pieces }) : undefined) });

  const subject = JSON.parse(blockOf(callsOf(calls, LENS)[0].prompt, "subject"));
  assert.deepEqual(subject.pieces, pieces);
});

test("code-tdd-light-review-reads-skipped-pieces-again-and-records-what-nobody-read", async () => {
  const pieces = [".pairingbuddy/run/subject/piece-01.diff", ".pairingbuddy/run/subject/piece-02.diff"];
  const skipsAll = (agentType, pb_key) => (agentType === LENS ? { ...lensReturn(pb_key), pieces_read: [] } : undefined);
  const { calls, result } = await runStage({ worker: skipsAll, runner: (commands) => (takesSnapshot(commands) ? snapshotAnswer({ ok: true, paths: ["CLAUDE.md"], pieces }) : undefined) });

  assert.equal(callsOf(calls, LENS).length, 2, "the cycle's review reads the skipped pieces once more");
  assert.deepEqual(JSON.parse(blockOf(callsOf(calls, LENS)[1].prompt, "subject")).pieces, pieces);
  assert.ok(result.lightReviews[0].notCovered.some((line) => pieces.every((piece) => line.includes(piece))), JSON.stringify(result.lightReviews));
});

test("code-tdd-light-review-subject-names-the-cycle-and-the-snapshot-diff", async () => {
  const { calls } = await runStage();

  const subject = JSON.parse(blockOf(callsOf(calls, LENS)[0].prompt, "subject"));
  assert.equal(subject.test_id, "t1");
  assert.equal(subject.subject_diff, ".pairingbuddy/run/subject.diff");
});

test("code-tdd-light-review-corpus-is-the-snapshot-paths", async () => {
  const paths = ["CLAUDE.md", "docs/a.md"];
  const { calls } = await runStage({ runner: (commands) => (takesSnapshot(commands) ? snapshotAnswer({ ok: true, paths }) : undefined) });

  assert.deepEqual(blockOf(callsOf(calls, LENS)[0].prompt, "corpus").split("\n").map((line) => JSON.parse(line)), paths);
});

test("code-tdd-light-review-retried-reviewer-label-carries-its-round", async () => {
  let spawned = 0;
  const { calls } = await runStage({ worker: (agentType) => (agentType === LENS && ++spawned === 1 ? null : undefined) });

  assert.deepEqual(callsOf(calls, LENS).map(({ opts }) => opts.label), ["pb1 code-tdd REFACTOR lens t1 r1", "pb1 code-tdd REFACTOR lens t1 r2"]);
});

test("code-tdd-light-review-a-fixer-stop-keeps-the-cycle-review-record", async () => {
  const { result } = await runStage({ runner: ([command]) => (command.startsWith("checkpoint --step refactor") ? refused("the tests failed") : undefined) });

  assert.equal(result.stopReason, "step-failed");
  assert.deepEqual(result.lightReviews, [{ item: "t1", focuses: ["code-smell", "test-quality"], findings: 2 }]);
});
