// Scenario: stage-paths-match-producers (plan-requirements and plan-architecture). The tests that call assert.fail are placeholders, RED until built.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

// The output file an agent writes, as contracts/agent-config.yaml declares it.
function agentOutputFile(agentConfig, agent) {
  const block = agentConfig.split(new RegExp(`^  ${agent}:\\n`, "m"))[1].split(/^  [a-z-]+:\n/m)[0];
  return block.split(/^    outputs:\n/m)[1].match(/^\s+file: (\S+)$/m)[1];
}

// The artifact path a stage source file hard-codes in its path constant.
function stagePath(source, constant) {
  return source.match(new RegExp(`const ${constant} = '([^']+)';`))[1];
}

test("stage-paths-equal-agent-config-files", () => {
  const agentConfig = read("contracts/agent-config.yaml");
  const requirementsStage = read("workflows-src/stages/plan-requirements.mjs");
  const architectureStage = read("workflows-src/stages/plan-architecture.mjs");

  const requirements = stagePath(requirementsStage, "requirementsPath");
  const architecture = stagePath(architectureStage, "architecturePath");

  assert.equal(
    requirements,
    agentOutputFile(agentConfig, "brainstorm-requirements"),
    "plan-requirements stage path must equal the brainstorm-requirements output file",
  );
  assert.equal(
    architecture,
    agentOutputFile(agentConfig, "solidify-architecture"),
    "plan-architecture stage path must equal the solidify-architecture output file",
  );
});

test("built-workflows-carry-new-paths", () => {
  const requirementsBuilt = read("workflows/plan-requirements.js");
  const architectureBuilt = read("workflows/plan-architecture.js");

  assert.equal(
    stagePath(requirementsBuilt, "requirementsPath"),
    ".pairingbuddy/plan/plan-requirements.json",
    "built plan-requirements must read plan-requirements.json",
  );
  assert.equal(
    stagePath(architectureBuilt, "architecturePath"),
    ".pairingbuddy/plan/plan-architecture.json",
    "built plan-architecture must read plan-architecture.json",
  );
  assert.ok(
    !requirementsBuilt.includes(".pairingbuddy/plan/requirements.json"),
    "built plan-requirements must not carry the short name requirements.json",
  );
  assert.ok(
    !architectureBuilt.includes(".pairingbuddy/plan/architecture.json"),
    "built plan-architecture must not carry the short name architecture.json",
  );
});
