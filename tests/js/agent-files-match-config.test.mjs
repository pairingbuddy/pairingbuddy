// agents/ and plugin.json hold exactly the agents in contracts/agent-config.yaml, and no retired agent comes back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { pipelineAgents } from "../../shared-node/stages.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

const RETIRED_AGENTS = [
  "commit-changes",
  "run-all-tests",
  "identify-code-issues",
  "identify-test-issues",
  "setup-spike",
  "curate-guidance",
];

const configuredAgents = () => [...pipelineAgents(ROOT)].sort();

test("agent-files-match-config", () => {
  const files = readdirSync(join(ROOT, "agents"))
    .filter((name) => name.endsWith(".md"))
    .map((name) => name.slice(0, -".md".length));

  assert.deepEqual(files.sort(), configuredAgents());
  assert.ok(files.includes("brainstorm-requirements"), "brainstorm-requirements is missing until PR 308 is in the base");
  assert.equal(files.length, 30);
});

test("plugin-registers-configured-agents", () => {
  const plugin = JSON.parse(readFileSync(join(ROOT, ".claude-plugin", "plugin.json"), "utf8"));

  const registered = [...plugin.agents].sort();

  assert.deepEqual(registered, configuredAgents().map((name) => `./agents/${name}.md`));
});

test("retired-agents-are-not-configured", () => {
  const configured = configuredAgents();

  const returned = RETIRED_AGENTS.filter((name) => configured.includes(name));

  assert.deepEqual(returned, [], "retired agents are back in contracts/agent-config.yaml");
});

test("no-orchestration-file-names-a-retired-agent", () => {
  // Whole hyphenated names only: _brainstorm_requirements() and curating-guidance are live.
  const retiredName = new RegExp(`(?<![\\w-])(${RETIRED_AGENTS.join("|")})(?![\\w-])`, "g");
  const files = ["agents", "contracts", "hooks", "skills", "commands", "workflows-src", "workflows"].flatMap((folder) =>
    readdirSync(join(ROOT, folder), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name)),
  );

  const mentions = files.flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(retiredName)].map(([name]) => `${relative(ROOT, file)}: ${name}`),
  );

  assert.deepEqual(mentions, [], "retired agents are named again");
});
