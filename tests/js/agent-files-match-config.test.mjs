// agents/ holds one file per agent in contracts/agent-config.yaml, so a retired agent leaves no file behind.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { pipelineAgents } from "../../shared-node/stages.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

test("agent-files-match-config", () => {
  const files = readdirSync(new URL("../../agents/", import.meta.url))
    .filter((name) => name.endsWith(".md"))
    .map((name) => name.slice(0, -".md".length));

  assert.deepEqual(files.sort(), [...pipelineAgents(ROOT)].sort());
});
