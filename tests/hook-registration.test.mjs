import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { REPO_ROOT } from "./helpers/run-hook.mjs";

const HOOKS_JSON = join(REPO_ROOT, "hooks", "hooks.json");

const loadHooks = () => JSON.parse(readFileSync(HOOKS_JSON, "utf8")).hooks;

// The entries of one event that invoke the given script.
const entriesRunning = (event, script) => loadHooks()[event].filter((entry) => entry.hooks.some((hook) => hook.command.includes(script)));

// hooks.json contains a PostToolUse entry that invokes solo-progress.mjs
test("registered in hooks json", () => {
  const soloProgressHooks = loadHooks().PostToolUse.flatMap((entry) => entry.hooks).filter((hook) => hook.command.includes("solo-progress.mjs"));

  assert.ok(soloProgressHooks.length >= 1, "PostToolUse hooks must contain an entry for solo-progress.mjs");
  for (const hook of soloProgressHooks) {
    assert.equal(hook.type, "command", `solo-progress.mjs entry must have type 'command', got ${JSON.stringify(hook.type)}`);
  }
});

// hooks.json contains a PostToolUse entry that invokes tap.mjs for its recorded tools
test("tap registered in hooks json", () => {
  const entries = entriesRunning("PostToolUse", "tap.mjs");

  assert.deepEqual(
    entries.map((entry) => entry.matcher).sort(),
    ["AskUserQuestion", "StructuredOutput|Workflow"],
    "PostToolUse must route exactly these tools to tap.mjs",
  );
  for (const entry of entries) {
    for (const hook of entry.hooks) assert.equal(hook.type, "command");
  }
});

// hooks.json contains one PreToolUse entry that invokes gate-boot.mjs for its gated tools
test("gate registered in hooks json", () => {
  const entries = entriesRunning("PreToolUse", "gate-boot.mjs");

  assert.equal(entries.length, 1, "PreToolUse must contain one entry for gate-boot.mjs");
  assert.equal(entries[0].matcher, "Workflow|Agent|Write|Edit|NotebookEdit|Bash|AskUserQuestion|Read|Grep|Glob|Skill");
  for (const hook of entries[0].hooks) assert.equal(hook.type, "command");
});
