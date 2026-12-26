// Scenarios iterate-gate-contract and iterate-asks-under-every-policy: explorations run one after another through the
// design-domain, design-build and design-gallery stages; G:iterate is a decide gate after the gallery that always asks the
// human under auto and Solo policy, and asks again after a redo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { baseLedger } from "./ledger-fixture.mjs";
import { askReason, dueGate, fileHash, gatesFor, isPassed, reopenStage } from "../../shared-node/gates.mjs";
import { withStageStatus } from "../../shared-node/stage-graph.mjs";

import bundled from "../../shared-node/stages-contract.mjs";

const SOURCE = JSON.parse(readFileSync(new URL("../../contracts/stages.json", import.meta.url), "utf8"));

test("parallel-design-workflow-removed", () => {
  const sut = ["../../workflows-src/stages/design-ux.mjs", "../../workflows/design-ux.js"];

  const left = sut.filter((path) => existsSync(new URL(path, import.meta.url)));

  assert.deepEqual(left, [], "explorations run through the three design stages, with no parallel design-ux workflow");
});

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

// G:iterate ends each exploration's run through the stages: only the last node, design-gallery, carries it.
test("iterate-gate-after-gallery", () => {
  assertGateSitsOnGalleryOnly("contracts/stages.json", SOURCE);
  assertGateSitsOnGalleryOnly("shared-node/stages-contract.mjs", bundled);
});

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

// A redo at G:iterate reopens the gallery stage, and the gate comes due and asks again once that stage has run.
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
