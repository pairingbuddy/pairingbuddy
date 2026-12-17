import { test } from "node:test";
import assert from "node:assert/strict";

import { runHook } from "./helpers/run-hook.mjs";
import { soloDir } from "./helpers/sandbox.mjs";

// stdout is empty when hook exits early because PAIRINGBUDDY_SOLO is not set
test("no stdout when solo disabled", () => {
  const stdinPayload = { tool_name: "Write", tool_input: { path: "some/file.py" } };

  const result = runHook({}, stdinPayload);

  assert.equal(result.stdout, "");
});

// stdout is empty when hook exits early because tool_name is not 'Agent'
test("no stdout when non task tool", () => {
  const stdinPayload = { tool_name: "Read", tool_input: { path: "some/file.py" } };

  const result = runHook({ PAIRINGBUDDY_SOLO: "true" }, stdinPayload);

  assert.equal(result.stdout, "");
});

// stdout is empty even when the hook successfully writes the status file
test("no stdout when writing status", (t) => {
  const dir = soloDir(t);
  const stdinPayload = { tool_name: "Agent", tool_input: { subagent_type: "write-tests" } };

  const result = runHook({ PAIRINGBUDDY_SOLO: "true" }, stdinPayload, dir);

  assert.equal(result.stdout, "");
});
