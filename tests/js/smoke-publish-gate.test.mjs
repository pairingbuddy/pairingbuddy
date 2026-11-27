import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { openQuestions } from "../../shared-node/questions.mjs";
import assert from "node:assert/strict";
import { isDoubtReason } from "../../shared-node/gates.mjs";
import * as s3 from "../smoke/s3.mjs";
import * as s4 from "../smoke/s4.mjs";
import * as s5 from "../smoke/s5.mjs";
import * as s6 from "../smoke/s6.mjs";
import * as s9 from "../smoke/s9.mjs";
// Tests for the publish gate outcome each live smoke fixes in its own setup (tests/smoke/s3.mjs, s4.mjs, s5.mjs, s6.mjs, s9.mjs).
// The live runs are by hand and are not test cases here.

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

function withRepo(body) {
  const repo = mkdtempSync(join(tmpdir(), "smoke-gate-"));
  try {
    mkdirSync(join(repo, ".pairingbuddy", "run"), { recursive: true });
    writeFileSync(join(repo, ".pairingbuddy", "run", "unit.json"), `${JSON.stringify({ tasks: [] })}\n`);
    body(repo);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

test("s3-setup-fixes-the-publish-gate-to-ask-whatever-the-model-leaves-open", () => {
  withRepo((repo) => {
    s3.fixPublishGate(repo, s3.PUBLISH_GATE_OUTCOME);

    const unit = readJson(join(repo, ".pairingbuddy", "run", "unit.json"));
    const open = openQuestions(unit).kept;
    assert.equal(s3.PUBLISH_GATE_OUTCOME, "ask", "S3 fixes the outcome ask");
    assert.equal(open.length, 1, "the setup leaves exactly one open question in unit.json");
    assert.equal(open[0].ambiguity, s3.PUBLISH_GATE_ASK_REASON, "the open question is the fixed reason");
    assert.ok(isDoubtReason(s3.PUBLISH_GATE_ASK_REASON), "the fixed reason is one the gate asks for on its own, an open doubt");
    assert.notEqual(s3.PUBLISH_GATE_ASK_REASON, s4.LENS_REASON, "the fixed reason is not the missing lens record");
  });
});

test("s3-setup-fixing-ask-twice-leaves-one-open-question", () => {
  withRepo((repo) => {
    s3.fixPublishGate(repo, "ask");
    const once = readFileSync(join(repo, ".pairingbuddy", "run", "unit.json"), "utf8");

    s3.fixPublishGate(repo, "ask");

    assert.equal(readFileSync(join(repo, ".pairingbuddy", "run", "unit.json"), "utf8"), once, "a second call changes nothing");
  });
});

test("s4-setup-fixes-the-publish-gate-to-pass-whatever-the-model-leaves-open", () => {
  withRepo((repo) => {
    s4.fixPublishGate(repo, s4.PUBLISH_GATE_OUTCOME);

    const guidance = readJson(join(repo, ".pairingbuddy", "human-guidance.json")).guidance;
    const unit = readJson(join(repo, ".pairingbuddy", "run", "unit.json"));
    assert.equal(s4.PUBLISH_GATE_OUTCOME, "pass", "S4 fixes the outcome pass");
    assert.equal(guidance.length, 1, "the setup writes one guidance entry");
    assert.match(guidance[0].feedback, /Leave no question open/, "the guidance tells the model to leave no question open");
    assert.equal(guidance[0].persistent, true, "the guidance carries over");
    assert.equal(openQuestions(unit).count, 0, "the setup opens no question");
  });
});

test("s4-setup-fixing-pass-twice-writes-the-guidance-once", () => {
  withRepo((repo) => {
    s4.fixPublishGate(repo, "pass");
    s4.fixPublishGate(repo, "pass");

    assert.equal(readJson(join(repo, ".pairingbuddy", "human-guidance.json")).guidance.length, 1, "a second call adds no second entry");
  });
});

test("smoke-fixed-gate-outcome-matches-what-each-smoke-asserts", () => {
  const asserted = { s3: "ask", s4: "pass", s5: "pass", s6: "pass", s9: "pass" };
  const fixed = { s3: s3.PUBLISH_GATE_OUTCOME, s4: s4.PUBLISH_GATE_OUTCOME, s5: s5.PUBLISH_GATE_OUTCOME, s6: s6.PUBLISH_GATE_OUTCOME, s9: s9.PUBLISH_GATE_OUTCOME };
  const askingSnapshot = { kind: "publish", needsHuman: { gate: "G:publish", reason: "open ambiguity" }, gates: {} };

  assert.throws(() => s4.assertDraftPr([askingSnapshot], null, null, null, "unit", []), /asks the human/, "S4's draft PR assertion, which S4 and S5 share, rejects a publish run that asks, so it expects a pass");
  for (const [smoke, outcome] of Object.entries(asserted)) {
    assert.equal(fixed[smoke], outcome, `${smoke} fixes ${fixed[smoke]} at G:publish but its assertions expect ${outcome}`);
  }
});

test("smoke-gate-outcome-is-applied-before-the-claude-run-starts", () => {
  const smokes = [
    { name: "s3", sut: s3, start: /runOne\("run1"/ },
    { name: "s4", sut: s4, start: /await runClaude\(/ },
    { name: "s5", sut: s5, start: /await runClaude\(/ },
    { name: "s6", sut: s6, start: /await runClaude\(/ },
    { name: "s9", sut: s9, start: /spawn\("bash"/ },
  ];
  const callOfFix = /(?<!function )\bfixPublishGate\(/;

  for (const { name, sut, start } of smokes) {
    const source = readFileSync(fileURLToPath(new URL(`../smoke/${name}.mjs`, import.meta.url)), "utf8");
    const fixAt = source.search(callOfFix);
    const runAt = source.search(start);

    assert.equal(typeof sut.fixPublishGate, "function", `${name} exports fixPublishGate, the setup step that writes the gate outcome into the repo`);
    assert.ok(fixAt >= 0, `${name} calls fixPublishGate in its setup`);
    assert.ok(runAt >= 0, `${name}'s claude run start was found by ${start}`);
    assert.ok(fixAt < runAt, `${name} calls fixPublishGate (at ${fixAt}) before its claude run starts (at ${runAt}), so the model's output cannot change the outcome`);
  }
});

test("smoke-setup-holds-the-pass-by-answering-each-question-the-model-defers-as-the-human", () => {
  const repo = mkdtempSync(join(tmpdir(), "smoke-gate-hold-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: repo });
    mkdirSync(join(repo, ".pairingbuddy", "run"), { recursive: true });
    const path = join(repo, ".pairingbuddy", "run", "unit.json");
    const questions = [{ gate: "G:task-end", task: "t", step: "s", ambiguity: "which rounding?" }, { gate: "G:task-end", task: "t", step: "s", ambiguity: "already done", answer: "x", answeredAt: "2026-01-01T00:00:00.000Z" }];
    writeFileSync(path, `${JSON.stringify({ tasks: [], questions })}\n`);
    const pluginDir = fileURLToPath(new URL("../..", import.meta.url));

    assert.equal(s3.holdPublishGate(repo, "ask", pluginDir)(), 0, "ask holds nothing");
    assert.equal(openQuestions(readJson(path)).count, 1);
    const release = s3.holdPublishGate(repo, "pass", pluginDir, { intervalMs: 3600000 });
    const answered = release();

    assert.equal(answered, 1, "the one open question is answered");
    assert.equal(openQuestions(readJson(path)).count, 0, "no question stays open, so G:publish passes by itself");
    assert.equal(readJson(path).questions[1].answer, "x", "an answered question is left as it was");
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("s4-s5-s6-fix-publish-gate-before-run", () => {
  const source = (name) => readFileSync(fileURLToPath(new URL(`../smoke/${name}.mjs`, import.meta.url)), "utf8");
  const fixCall = /(?<!function )\bfixPublishGate\(\s*([\w.]+)\s*,\s*PUBLISH_GATE_OUTCOME\s*\)/;
  const s4Source = source("s4");
  const s5Source = source("s5");
  const s6Source = source("s6");

  assert.equal(s4.PUBLISH_GATE_OUTCOME, "pass", "S4 states the outcome pass");
  assert.equal(s5.PUBLISH_GATE_OUTCOME, "pass", "S5 states the outcome pass");
  assert.equal(s6.PUBLISH_GATE_OUTCOME, "pass", "S6 states the outcome pass");

  assert.ok(s4Source.search(fixCall) >= 0, "S4 calls fixPublishGate with its stated outcome");
  assert.ok(s4Source.search(fixCall) < s4Source.search(/await runClaude\(/), "S4 fixes the gate before its first runClaude");

  const s5Drive = s5Source.match(/async function driveRun\([^)]*\)\s*\{[\s\S]*?\n\}\n/)[0];
  assert.ok(s5Drive.search(fixCall) >= 0 && s5Drive.search(fixCall) < s5Drive.search(/await runClaude\(/), "S5's driveRun fixes the gate with its stated outcome before its runClaude");
  assert.equal(s5Source.match(/await driveRun\(/g).length, 2, "S5's refactoring half and spike half both run through driveRun");
  assert.equal(s5Source.match(/await runClaude\(/g).length, 1, "S5 has no claude run outside driveRun");

  const s6Make = s6Source.match(/function makeS6Repo\([^)]*\)\s*\{[\s\S]*?\n\}\n/)[0];
  assert.ok(s6Make.search(fixCall) >= 0, "S6's makeS6Repo fixes the gate with its stated outcome");
  assert.ok(s6Make.match(fixCall)[1].startsWith("made."), "the gate is fixed in the repo makeS6Repo built");
  assert.ok(s6Source.search(/makeS6Repo\(record\);/) < s6Source.search(/await driveSession\(ctx, "session 1"/), "S6 builds and fixes its repo before its first session runs claude");
});

test("no-smoke-guidance-text-sets-gate-outcome", () => {
  const smokes = { s3, s4, s5, s6, s9 };

  for (const [name, sut] of Object.entries(smokes)) {
    for (const outcome of ["ask", "pass"]) {
      withRepo((repo) => {
        sut.fixPublishGate(repo, outcome);

        const guidancePath = join(repo, ".pairingbuddy", "human-guidance.json");
        const entries = existsSync(guidancePath) ? readJson(guidancePath).guidance : [];
        assert.deepEqual(entries, [], `${name} fixing ${outcome} writes no human guidance text to steer the gate`);
      });
    }

    const source = readFileSync(fileURLToPath(new URL(`../smoke/${name}.mjs`, import.meta.url)), "utf8");
    assert.doesNotMatch(source, /human-guidance/, `${name} does not write the human guidance file`);
  }

  withRepo((repo) => {
    s4.fixPublishGate(repo, "pass");
    const unit = readJson(join(repo, ".pairingbuddy", "run", "unit.json"));
    assert.equal(openQuestions(unit).count, 0, "with the outcome pass the setup itself opens no question, and holdPublishGate answers any the model defers");
  });
});
