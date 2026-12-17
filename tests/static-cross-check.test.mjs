// Static cross-check of the agent references in the deterministic workflow.
//
// stages.json, lenses.json and the workflow scripts name agents. Each name has to exist in contracts/agent-config.yaml,
// as agents/<name>.md and in .claude-plugin/plugin.json. No LLM calls: the check reads files only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { basename, extname, join } from "node:path";

import { AGENTS_DIR, REPO_ROOT, exists, loadAgentConfig, loadPluginJson, readJson, readText } from "./contracts/files.mjs";

const STAGE_SCRIPT_DIR = join(REPO_ROOT, "workflows-src", "stages");
const BUNDLE_DIR = join(REPO_ROOT, "workflows");

// Names written as `pairingbuddy:<name>` that are skills, not agents.
const SKILL_PREFIXED_NAMES = new Set(["code"]);
// `role: '<name>'` values in the script sources that are not agents: the fix role is resolved to the lens row's `fix` agent.
const NON_AGENT_ROLES = new Set(["fix"]);
// A lens row names no fix agent with this value.
const NO_FIX_AGENT = "none";

const PREFIXED_REFERENCE = /pairingbuddy:([a-z][a-z-]*)/g;
const ROLE_REFERENCE = /\brole\s*[:=]\s*'([a-z][a-z-]*)'/g;
const ARTIFACT_EVIDENCE_PREFIX = "artifact:";

const stageNodeNames = (stages) =>
  new Set(Object.values(stages.taskTypes).flatMap((taskType) => taskType.nodes.map((node) => node.name)));

// Agent names stages.json references, as a set.
function stageAgentReferences(stages) {
  const names = new Set(stages.newPathAgents);
  for (const taskType of Object.values(stages.taskTypes)) {
    for (const node of taskType.nodes) {
      for (const evidence of node.evidence) {
        if (evidence.startsWith(ARTIFACT_EVIDENCE_PREFIX)) names.add(evidence.slice(ARTIFACT_EVIDENCE_PREFIX.length));
      }
    }
  }
  return names;
}

// Agent names lenses.json references, as a set.
function lensAgentReferences(lenses) {
  const names = new Set();
  for (const row of lenses.rows) {
    if (row.fix !== NO_FIX_AGENT) names.add(row.fix);
    for (const agent of row.agents ?? []) names.add(agent.role);
  }
  return names;
}

// Agent names the script texts reference, as a set. A reference is `pairingbuddy:<name>` or a `role: '<name>'` literal;
// skill names and the fix role are left out. Stage node names are not left out: a script that references an agent
// named like a stage is still checked.
function scriptAgentReferences(scriptTexts, skillNames) {
  const names = new Set();
  for (const text of scriptTexts) {
    for (const match of text.matchAll(PREFIXED_REFERENCE)) names.add(match[1]);
    for (const match of text.matchAll(ROLE_REFERENCE)) names.add(match[1]);
  }
  return new Set([...names].filter((name) => !skillNames.has(name) && !NON_AGENT_ROLES.has(name)));
}

// The referenced names the registry does not hold, sorted.
const missingAgents = (references, registry) => [...references].filter((name) => !registry.has(name)).sort();

const filesIn = (dir, extension) =>
  readdirSync(dir)
    .filter((name) => name.endsWith(extension))
    .map((name) => join(dir, name));

function scriptTexts() {
  return [
    ...filesIn(STAGE_SCRIPT_DIR, ".mjs"),
    ...filesIn(join(REPO_ROOT, "workflows-src", "shared"), ".mjs"),
    ...filesIn(join(REPO_ROOT, "shared-node"), ".mjs"),
    ...filesIn(BUNDLE_DIR, ".js"),
  ].map(readText);
}

const REFERENCE_SOURCES = ["stages.json", "lenses.json", "scripts"];
const REGISTRY_NAMES = ["agent-config.yaml", "agents/<name>.md", "plugin.json"];

const stages = readJson(join(REPO_ROOT, "contracts", "stages.json"));
const references = {
  "stages.json": stageAgentReferences(stages),
  "lenses.json": lensAgentReferences(readJson(join(REPO_ROOT, "contracts", "lenses.json"))),
  scripts: scriptAgentReferences(scriptTexts(), SKILL_PREFIXED_NAMES),
};
const registries = {
  "agent-config.yaml": new Set(Object.keys(loadAgentConfig().agents)),
  "agents/<name>.md": new Set(filesIn(AGENTS_DIR, ".md").map((path) => basename(path, ".md"))),
  "plugin.json": new Set(loadPluginJson().agents.map((entry) => basename(entry, extname(entry)))),
};

for (const source of REFERENCE_SOURCES) {
  for (const registryName of REGISTRY_NAMES) {
    test(`every agent referenced by ${source} exists in registry ${registryName}`, () => {
      const missing = missingAgents(references[source], registries[registryName]);

      assert.deepEqual(missing, [], `${source} references agents missing from ${registryName}`);
    });
  }
}

for (const source of REFERENCE_SOURCES) {
  test(`${source} references at least one agent`, () => {
    assert.ok(references[source].size > 0, `no agent reference found in ${source}`);
  });
}

for (const [scriptDir, suffix] of [
  [STAGE_SCRIPT_DIR, ".mjs"],
  [BUNDLE_DIR, ".js"],
]) {
  test(`every stage node has a workflow script in ${basename(scriptDir)}${suffix}`, () => {
    const missing = [...stageNodeNames(stages)].filter((name) => !exists(join(scriptDir, `${name}${suffix}`))).sort();

    assert.deepEqual(missing, [], `stage nodes without a script in ${basename(scriptDir)}`);
  });
}

test("missing agent in stages is reported", () => {
  const fakeStages = {
    newPathAgents: ["lens", "ghost-agent"],
    taskTypes: { t: { nodes: [{ name: "n", evidence: ["artifact:phantom"] }] } },
  };

  const found = stageAgentReferences(fakeStages);

  assert.deepEqual(missingAgents(found, new Set(["lens"])), ["ghost-agent", "phantom"]);
});

test("missing agent in lenses is reported", () => {
  const lenses = {
    rows: [{ fix: "ghost-fixer", agents: [{ role: "ghost-role" }] }, { fix: "none" }],
  };

  const found = lensAgentReferences(lenses);

  assert.deepEqual(missingAgents(found, new Set()), ["ghost-fixer", "ghost-role"]);
});

test("missing agent in script is reported", () => {
  const text = "agent: 'pairingbuddy:ghost-agent', role: 'ghost-role', role: 'fix', 'pairingbuddy:code'";

  const found = scriptAgentReferences([text], new Set(["code"]));

  assert.deepEqual(missingAgents(found, new Set(["lens"])), ["ghost-agent", "ghost-role"]);
});

test("script agent named like a stage is reported", () => {
  const text = "agent: 'pairingbuddy:stage-named-ghost'";

  const found = scriptAgentReferences([text], new Set(["code"]));

  assert.deepEqual(missingAgents(found, new Set(["lens"])), ["stage-named-ghost"]);
});
