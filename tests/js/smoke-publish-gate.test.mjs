import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { isDoubtReason } from "../../shared-node/gates.mjs";
import * as s3 from "../smoke/s3.mjs";
import * as s4 from "../smoke/s4.mjs";
import * as s5 from "../smoke/s5.mjs";
import * as s6 from "../smoke/s6.mjs";
import * as s9 from "../smoke/s9.mjs";
// Tests for the publish gate outcome each live smoke fixes in its own setup (tests/smoke/s3.mjs, s4.mjs, s5.mjs, s6.mjs, s9.mjs).
// The live runs are by hand and are not test cases here.

test("s3-setup-fixes-the-publish-gate-to-ask-whatever-the-model-leaves-open", () => {
  const fixed = { outcome: s3.PUBLISH_GATE_OUTCOME, reason: s3.PUBLISH_GATE_ASK_REASON };

  assert.equal(fixed.outcome, "ask", "S3's setup names the outcome it fixes at G:publish as ask, a constant of the script and not something read from the model's run");
  assert.equal(typeof fixed.reason, "string", "S3's setup names the reason the gate asks for");
  assert.ok(isDoubtReason(fixed.reason), `the fixed reason "${fixed.reason}" is one the gate asks for on its own, an open doubt`);
  assert.notEqual(fixed.reason, s4.LENS_REASON, "the fixed reason is not the missing lens record, which S3 never answers");
});

test("s4-setup-fixes-the-publish-gate-to-pass-whatever-the-model-leaves-open", () => {
  const fixed = { outcome: s4.PUBLISH_GATE_OUTCOME };

  assert.equal(fixed.outcome, "pass", "S4's setup names the outcome it fixes at G:publish as pass, a constant of the script and not something read from the model's run");
  assert.notEqual(fixed.outcome, s3.PUBLISH_GATE_OUTCOME, "S4 fixes the opposite outcome to S3, which asks");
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
