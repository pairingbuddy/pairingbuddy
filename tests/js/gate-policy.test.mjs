// Why a gate asks for its policy and its class (policyReason, gateOwnReason in shared-node/gates.mjs), with no repo. The
// hook that records the policy and the CLI that reads it are gate-eval.test.mjs's, with one mode and one class each.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { gateOwnReason, policyReason } from "../../shared-node/gates.mjs";

describe("the gate policy", () => {
  test("auto gives no reason to ask", () => {
    assert.equal(policyReason({ policy: { mode: "auto", source: "permission_mode" } }), null);
  });

  test("any other mode asks at a continue gate and names the mode as the reason", () => {
    for (const mode of ["default", "acceptEdits", "plan", "bypassPermissions", "dontAsk"]) {
      assert.equal(policyReason({ policy: { mode, source: "permission_mode" } }), `the gate policy is ${mode}, not auto`);
    }
  });

  test("a run with no recorded policy asks", () => {
    assert.equal(policyReason({ policy: { mode: "", source: "" } }), "no gate policy is recorded");
  });
});

describe("the gate's class", () => {
  test("a decide-class gate always asks, a conditional one asks while no classifier reports certain, a continue one does not", () => {
    assert.equal(gateOwnReason({ name: "G:second", class: "decide" }, {}), "it is a decide gate, which always asks");
    assert.equal(gateOwnReason({ name: "G:second", class: "conditional" }, {}), "no classifier reports certain");
    assert.equal(gateOwnReason({ name: "G:second", class: "continue" }, {}), null);
  });
});
