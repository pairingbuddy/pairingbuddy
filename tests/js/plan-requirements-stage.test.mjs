// Scenario: requirements-lens-map, fix-loop-models, attempt-cap-set-aside, rollback-without-commit, misalignment-corpus (plan-requirements). The tests that call notImplemented are placeholders, RED until built.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, copyFileSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { blockOf, runScript } from "./harness.mjs";
import { execFileSync } from "./pb-in-process.mjs";
import { fixAttemptRound } from "../../shared-node/keys.mjs";
import { buildLabel } from "../../shared-node/labels.mjs";

const STAGE = fileURLToPath(new URL("../../workflows/plan-requirements.js", import.meta.url));
const ARGS = { attempt: 1, pluginRoot: "/plugins/pairingbuddy", task: { description: "plan a feature" } };
const CORPUS = ["CLAUDE.md"];

// The lens call answers a valid lens result with no findings, the runner relays a snapshot, every other call answers {}.
const REPLIES = {
  "pairingbuddy:lens": { findings: [] },
  "pairingbuddy:runner": { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, paths: CORPUS }) },
};
const standIn = async (_prompt, { agentType }) => REPLIES[agentType] ?? {};
const spawnedLenses = (calls) => calls.filter(({ opts }) => opts.agentType === "pairingbuddy:lens").map(({ prompt, opts }) => `${JSON.parse(blockOf(prompt, "lens"))}:${opts.model}`);
const BIAS_LABEL = buildLabel({ stage: "plan-requirements", phase: null, role: "bias", item: null, round: 1 });
const modelsOfLabel = (calls, label) => calls.filter(({ opts }) => opts.label === label).map(({ opts }) => opts.model);
const modelsOfAgent = (calls, agentType) => calls.filter(({ opts }) => opts.agentType === agentType).map(({ opts }) => opts.model);

const producerAgentType = "pairingbuddy:brainstorm-requirements";
const notImplemented = (name) => assert.fail(`not implemented: ${name}`);

test("requirements-lenses-match-map", async () => {
  const { calls } = await runScript(STAGE, { args: ARGS, agent: standIn });

  const map = JSON.parse(readFileSync(fileURLToPath(new URL("../../contracts/lenses.json", import.meta.url)), "utf8"));
  const row = map.rows.find((r) => r.row === "plan-requirements");
  const expected = row.lenses.map((lens) => `${lens.name}:${lens.model}`);
  assert.deepEqual(spawnedLenses(calls), expected, "the stage spawns exactly the lenses the map lists, at the models it names");
});

test("requirements-lenses-carry-brief", async () => {
  const { calls } = await runScript(STAGE, { args: ARGS, agent: standIn });

  const map = JSON.parse(readFileSync(fileURLToPath(new URL("../../contracts/lenses.json", import.meta.url)), "utf8"));
  const row = map.rows.find((r) => r.row === "plan-requirements");
  const lensCalls = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:lens");
  assert.equal(lensCalls.length, row.lenses.length, "the stage spawns a lens call per lens the map lists");
  for (const { prompt } of lensCalls) {
    const lens = JSON.parse(blockOf(prompt, "lens"));
    const expected = row.lenses.find((entry) => entry.name === lens).brief;
    assert.equal(JSON.parse(blockOf(prompt, "brief")), expected, `the ${lens} lens carries the brief the map gives it`);
  }
});

test("requirements-bias-and-synth-at-opus", async () => {
  const { calls } = await runScript(STAGE, { args: ARGS, agent: standIn });

  assert.deepEqual(modelsOfLabel(calls, BIAS_LABEL), ["opus"], "one bias check, at opus");
  assert.deepEqual(modelsOfAgent(calls, "pairingbuddy:synthesizer"), ["opus"], "one synthesizer, at opus");
});

test("requirements-stage-uses-lens-attack", async () => {
  const said = (lens, n) => ({ rule: `${lens}-rule-${n}`, severity: "medium", kind: "risk", title: `${lens} issue ${n}`, claim: `${lens} claim number ${n} differs`, where: `requirements.json:${lens}.${n}` });
  const findingsOf = (lens, count) => Array.from({ length: count }, (_, i) => said(lens, i + 1));
  const LENS_FINDINGS = { ambiguity: findingsOf("ambiguity", 12), testability: findingsOf("testability", 5) };
  const manyFindings = async (prompt, opts) => {
    if (opts.agentType === "pairingbuddy:lens") return { findings: LENS_FINDINGS[JSON.parse(blockOf(prompt, "lens"))] ?? [] };
    return standIn(prompt, opts);
  };

  const { calls, logs } = await runScript(STAGE, { args: ARGS, agent: manyFindings });

  const refuters = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:refuter" && opts.label !== BIAS_LABEL);
  assert.equal(refuters.length, 10, "refute level one sends a refuter per finding, capped at 10 of the 15 kept");
  assert.ok(logs.includes("lens ambiguity trimmed 2 finding(s) past its cap"), "a lens keeps at most 10 findings");
});

test("requirements-fix-producer-sonnet", async () => {
  const FIX_LABEL = buildLabel({ stage: "plan-requirements", phase: null, role: "fix", item: "g1", round: fixAttemptRound(1) });
  const finding = { rule: "ambiguity-rule-1", severity: "medium", kind: "fix-here", title: "ambiguity issue", claim: "the requirement can be read two ways", where: "requirements.json:ambiguity.1" };
  const lensOf = (prompt) => JSON.parse(blockOf(prompt, "lens"));
  const findingIdOf = (prompt) => /^Finding id: (.+)$/m.exec(prompt)[1];
  const survivingFinding = async (prompt, opts) => {
    if (opts.agentType === "pairingbuddy:lens") {
      const findings = lensOf(prompt) === "ambiguity" ? [finding] : [];
      return { findings };
    }
    if (opts.agentType === "pairingbuddy:refuter" && opts.label !== BIAS_LABEL) {
      return { finding_id: findingIdOf(prompt), verdict: "survives", reason: "the attack failed", ambiguity: null, not_checked: null };
    }
    return standIn(prompt, opts);
  };

  const { calls } = await runScript(STAGE, { args: ARGS, agent: survivingFinding });

  assert.deepEqual(modelsOfLabel(calls, FIX_LABEL), ["sonnet"], "one fix pass for the surviving finding, the producer at sonnet");
});

test("requirements-course-checker-opus", async () => {
  const CHECKER_LABEL = buildLabel({ stage: "plan-requirements", phase: null, role: "course-checker", item: "g1", round: fixAttemptRound(1) });
  const finding = { rule: "ambiguity-rule-1", severity: "medium", kind: "fix-here", title: "ambiguity issue", claim: "the requirement can be read two ways", where: "requirements.json:ambiguity.1" };
  const lensOf = (prompt) => JSON.parse(blockOf(prompt, "lens"));
  const findingIdOf = (prompt) => /^Finding id: (.+)$/m.exec(prompt)[1];
  const survivingFinding = async (prompt, opts) => {
    if (opts.agentType === "pairingbuddy:lens") {
      const findings = lensOf(prompt) === "ambiguity" ? [finding] : [];
      return { findings };
    }
    if (opts.agentType === "pairingbuddy:refuter" && opts.label !== BIAS_LABEL) {
      return { finding_id: findingIdOf(prompt), verdict: "survives", reason: "the attack failed", ambiguity: null, not_checked: null };
    }
    if (opts.agentType === "pairingbuddy:course-checker") {
      return { finding_id: JSON.parse(blockOf(prompt, "findings"))[0].id, verdict: "better", mistake: "none", what_went_wrong: "" };
    }
    return standIn(prompt, opts);
  };

  const { calls } = await runScript(STAGE, { args: ARGS, agent: survivingFinding });

  assert.deepEqual(modelsOfLabel(calls, CHECKER_LABEL), ["opus"], "one course check for the fix group, the checker at opus");
  assert.deepEqual(modelsOfAgent(calls, "pairingbuddy:course-checker"), ["opus"], "every course-checker spawn of the requirements stage runs at opus");
});

test("requirements-past-cap-sets-aside", async () => {
  const FIX_KEY_PREFIX = "plan-requirements.fix.g1.";
  const SET_ASIDE_NOTE = "the fix moved the requirements off course";
  const finding = { rule: "ambiguity-rule-1", severity: "medium", kind: "fix-here", title: "ambiguity issue", claim: "the requirement can be read two ways", where: "requirements.json:ambiguity.1" };
  const lensOf = (prompt) => JSON.parse(blockOf(prompt, "lens"));
  const findingIdOf = (prompt) => /^Finding id: (.+)$/m.exec(prompt)[1];
  const commandsOf = (prompt) => blockOf(prompt, "commands");
  const alwaysOffCourse = async (prompt, opts) => {
    if (opts.agentType === "pairingbuddy:lens") return { findings: lensOf(prompt) === "ambiguity" ? [finding] : [] };
    if (opts.agentType === "pairingbuddy:refuter" && opts.label !== BIAS_LABEL) {
      return { finding_id: findingIdOf(prompt), verdict: "survives", reason: "the attack failed", ambiguity: null, not_checked: null };
    }
    if (opts.agentType === "pairingbuddy:course-checker") {
      return { finding_id: JSON.parse(blockOf(prompt, "findings"))[0].id, verdict: "wrong-direction", mistake: "other", what_went_wrong: "off course" };
    }
    if (opts.agentType === "pairingbuddy:runner" && commandsOf(prompt).includes("rollback --artifact")) {
      return { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, note: SET_ASIDE_NOTE }) };
    }
    return standIn(prompt, opts);
  };

  const { calls, result } = await runScript(STAGE, { args: ARGS, agent: alwaysOffCourse });

  const fixKeys = calls.filter(({ prompt, opts }) => opts.agentType === producerAgentType && prompt.includes(`Return pb_key exactly as: ${FIX_KEY_PREFIX}`)).length;
  assert.equal(fixKeys, 5, "the fix is tried up to the cap of 5 attempts and no more");
  assert.equal(result.lensAttack.capped, true, "past the cap the work is set aside");
  assert.ok(result.lensAttack.lessons.includes(SET_ASIDE_NOTE), "the set-aside carries pb's note");
  assert.equal(result.stopReason ?? null, null, "the cap never stops the run");
  const commands = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:runner").map(({ prompt }) => commandsOf(prompt)).join("\n");
  assert.ok(!commands.includes("stage stop"), "no stage stop runs");
  assert.ok(commands.includes("stage finish"), "the stage goes on to finish");
});

test("requirements-bad-verdict-rollback-artifact", async () => {
  const finding = { rule: "ambiguity-rule-1", severity: "medium", kind: "fix-here", title: "ambiguity issue", claim: "the requirement can be read two ways", where: "requirements.json:ambiguity.1" };
  const lensOf = (prompt) => JSON.parse(blockOf(prompt, "lens"));
  const findingIdOf = (prompt) => /^Finding id: (.+)$/m.exec(prompt)[1];
  const commandsOf = (prompt) => blockOf(prompt, "commands");
  const badVerdict = async (prompt, opts) => {
    if (opts.agentType === "pairingbuddy:lens") return { findings: lensOf(prompt) === "ambiguity" ? [finding] : [] };
    if (opts.agentType === "pairingbuddy:refuter" && opts.label !== BIAS_LABEL) {
      return { finding_id: findingIdOf(prompt), verdict: "survives", reason: "the attack failed", ambiguity: null, not_checked: null };
    }
    if (opts.agentType === "pairingbuddy:course-checker") {
      return { finding_id: JSON.parse(blockOf(prompt, "findings"))[0].id, verdict: "wrong-direction", mistake: "other", what_went_wrong: "off course" };
    }
    return standIn(prompt, opts);
  };

  const { calls } = await runScript(STAGE, { args: ARGS, agent: badVerdict });

  const commands = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:runner").map(({ prompt }) => commandsOf(prompt));
  assert.ok(commands.some((text) => text.includes("rollback --artifact --from plan-requirements.fix.g1.")), "a bad verdict rolls the document back with pb rollback --artifact");
  assert.ok(!commands.some((text) => /rollback (?!--artifact)/.test(text)), "no commit-based rollback runs");
});

test("requirements-misalignment-gets-corpus", async () => {
  const SNAPSHOT_CORPUS = ["CLAUDE.md", "ARCHITECTURE.md", "docs/with \"quote\".md"];
  const snapshotReplies = { ...REPLIES, "pairingbuddy:runner": { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, paths: SNAPSHOT_CORPUS }) } };
  const snapshotAgent = async (_prompt, { agentType }) => snapshotReplies[agentType] ?? {};

  const { calls } = await runScript(STAGE, { args: ARGS, agent: snapshotAgent });

  const misalignmentIndex = calls.findIndex(({ prompt, opts }) => opts.agentType === "pairingbuddy:lens" && JSON.parse(blockOf(prompt, "lens")) === "corpus-misalignment");
  const snapshotIndex = calls.findIndex(({ opts }) => opts.agentType === "pairingbuddy:runner");
  assert.ok(snapshotIndex >= 0 && snapshotIndex < misalignmentIndex, "the snapshot is read before the corpus-misalignment lens spawns");
  const corpusLines = blockOf(calls[misalignmentIndex].prompt, "corpus").split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(corpusLines, SNAPSHOT_CORPUS, "the corpus-misalignment lens prompt lists every corpus path the snapshot returned, in order");
});

test("requirements-lens-subject-path", async () => {
  const { calls } = await runScript(STAGE, { args: ARGS, agent: standIn });

  const lensCalls = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:lens");
  assert.ok(lensCalls.length > 0, "the stage spawns lens calls");
  for (const { prompt } of lensCalls) {
    assert.ok(prompt.includes(".pairingbuddy/plan/plan-requirements.json"), "each lens call names the file the producer writes as the subject");
    assert.ok(!prompt.includes(".pairingbuddy/plan/requirements.json"), "no lens call names the short requirements.json");
  }
});

test("requirements-fix-and-rollback-path", async () => {
  const PRODUCED = ".pairingbuddy/plan/plan-requirements.json";
  const SHORT = ".pairingbuddy/plan/requirements.json";
  const finding = { rule: "ambiguity-rule-1", severity: "medium", kind: "fix-here", title: "ambiguity issue", claim: "the requirement can be read two ways", where: "requirements.json:ambiguity.1" };
  const lensOf = (prompt) => JSON.parse(blockOf(prompt, "lens"));
  const findingIdOf = (prompt) => /^Finding id: (.+)$/m.exec(prompt)[1];
  const badVerdict = async (prompt, opts) => {
    if (opts.agentType === "pairingbuddy:lens") return { findings: lensOf(prompt) === "ambiguity" ? [finding] : [] };
    if (opts.agentType === "pairingbuddy:refuter" && opts.label !== BIAS_LABEL) {
      return { finding_id: findingIdOf(prompt), verdict: "survives", reason: "the attack failed", ambiguity: null, not_checked: null };
    }
    if (opts.agentType === "pairingbuddy:course-checker") {
      return { finding_id: JSON.parse(blockOf(prompt, "findings"))[0].id, verdict: "wrong-direction", mistake: "other", what_went_wrong: "off course" };
    }
    return standIn(prompt, opts);
  };

  const { calls } = await runScript(STAGE, { args: ARGS, agent: badVerdict });

  const fixCalls = calls.filter(({ prompt, opts }) => opts.agentType === producerAgentType && prompt.includes("Return pb_key exactly as: plan-requirements.fix.g1."));
  assert.ok(fixCalls.length > 0, "the stage spawns a fix producer");
  for (const { prompt } of fixCalls) {
    assert.ok(prompt.includes(PRODUCED), "the fix producer is given the file the producer writes");
    assert.ok(!prompt.includes(SHORT), "the fix producer is never given the short requirements.json");
  }
  const checkerCalls = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:course-checker");
  assert.ok(checkerCalls.length > 0, "the stage spawns a course checker");
  assert.ok(checkerCalls[0].prompt.includes(PRODUCED), "the first fix is judged against the file the producer writes as its before artifact");
  assert.ok(!checkerCalls[0].prompt.includes(SHORT), "the before artifact is never the short requirements.json");
  const commands = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:runner").map(({ prompt }) => blockOf(prompt, "commands"));
  assert.ok(commands.some((text) => text.includes("rollback --artifact --from plan-requirements.fix.g1.")), "the bad verdict sets the fix aside by artifact, from the fix key");
  assert.ok(!commands.some((text) => text.includes(SHORT)), "no rollback or other runner command names the short requirements.json");
});

// Test case: requirements-past-cap-note-without-pb-note
test("requirements-past-cap-note-without-pb-note", async () => {
  const finding = { rule: "ambiguity-rule-1", severity: "medium", kind: "fix-here", title: "ambiguity issue", claim: "the requirement can be read two ways", where: "requirements.json:ambiguity.1" };
  const lensOf = (prompt) => JSON.parse(blockOf(prompt, "lens"));
  const findingIdOf = (prompt) => /^Finding id: (.+)$/m.exec(prompt)[1];
  const commandsOf = (prompt) => blockOf(prompt, "commands");
  const alwaysOffCourseNoNote = async (prompt, opts) => {
    if (opts.agentType === "pairingbuddy:lens") return { findings: lensOf(prompt) === "ambiguity" ? [finding] : [] };
    if (opts.agentType === "pairingbuddy:refuter" && opts.label !== BIAS_LABEL) {
      return { finding_id: findingIdOf(prompt), verdict: "survives", reason: "the attack failed", ambiguity: null, not_checked: null };
    }
    if (opts.agentType === "pairingbuddy:course-checker") {
      return { finding_id: JSON.parse(blockOf(prompt, "findings"))[0].id, verdict: "wrong-direction", mistake: "other", what_went_wrong: "off course" };
    }
    if (opts.agentType === "pairingbuddy:runner" && commandsOf(prompt).includes("rollback --artifact")) {
      return { cli_exit_code: 0, cli_output: JSON.stringify({ ok: true }) };
    }
    return standIn(prompt, opts);
  };

  // The stage is bundled from its sources here, so the check follows the source of the fix loop, not a stale generated copy.
  const REPO = fileURLToPath(new URL("../../", import.meta.url));
  const root = mkdtempSync(join(tmpdir(), "pb-req-note-"));
  let run;
  try {
    mkdirSync(join(root, "workflows-src", "stages"), { recursive: true });
    symlinkSync(join(REPO, "shared-node"), join(root, "shared-node"));
    symlinkSync(join(REPO, "workflows-src", "shared"), join(root, "workflows-src", "shared"));
    symlinkSync(join(REPO, "contracts"), join(root, "contracts"));
    copyFileSync(join(REPO, "workflows-src", "stages", "plan-requirements.mjs"), join(root, "workflows-src", "stages", "plan-requirements.mjs"));
    execFileSync(process.execPath, [join(REPO, "scripts", "build-workflows.mjs"), "--root", root, "--src", join(root, "workflows-src"), "--out", join(root, "out")]);
    run = await runScript(join(root, "out", "plan-requirements.js"), { args: ARGS, agent: alwaysOffCourseNoNote });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  const { calls, result } = run;

  const setAsideNotes = result.lensAttack.lessons.filter((lesson) => /set aside/i.test(lesson) && /\bcap\b/i.test(lesson) && /\b5\b/.test(lesson));
  assert.equal(setAsideNotes.length, 1, `the stage's own set-aside note naming the cap of 5 is in lessons: ${JSON.stringify(result.lensAttack.lessons)}`);
  assert.equal(result.lensAttack.capped, true, "past the cap the work is set aside");
  assert.equal(result.stopReason ?? null, null, "the cap never stops the run");
  const commands = calls.filter(({ opts }) => opts.agentType === "pairingbuddy:runner").map(({ prompt }) => commandsOf(prompt)).join("\n");
  assert.ok(!commands.includes("stage stop"), "no stage stop runs");
  assert.ok(commands.includes("stage finish"), "the stage goes on to finish");
});
