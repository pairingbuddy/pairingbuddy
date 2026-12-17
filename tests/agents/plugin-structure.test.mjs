// Structural validation tests for plugin.json.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import { PLUGIN_JSON, REPO_ROOT, exists, loadPluginJson } from "../contracts/files.mjs";

// A plugin.json path such as ./agents/x.md, resolved from the repo root.
const resolveFromRoot = (path) => join(REPO_ROOT, path.replace(/^[./]+/, ""));

test("plugin.json exists", () => {
  assert.ok(exists(PLUGIN_JSON), `plugin.json not found at ${PLUGIN_JSON}`);
});

test("plugin agent paths exist", () => {
  for (const agentPath of loadPluginJson().agents ?? []) {
    const fullPath = resolveFromRoot(agentPath);

    assert.ok(exists(fullPath), `Agent file not found: ${agentPath} (resolved to ${fullPath})`);
  }
});

test("plugin skills path exists", () => {
  const skillsPath = loadPluginJson().skills;

  if (skillsPath) {
    const fullPath = resolveFromRoot(skillsPath);
    assert.ok(exists(fullPath), `Skills directory not found: ${skillsPath} (resolved to ${fullPath})`);
  }
});

test("plugin commands path exists", () => {
  const commandsPath = loadPluginJson().commands;

  if (commandsPath) {
    const fullPath = resolveFromRoot(commandsPath);
    assert.ok(exists(fullPath), `Commands directory not found: ${commandsPath} (resolved to ${fullPath})`);
  }
});
