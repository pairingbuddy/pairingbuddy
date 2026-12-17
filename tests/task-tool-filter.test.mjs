import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";

import { runHook } from "./helpers/run-hook.mjs";
import { tempDir } from "./helpers/sandbox.mjs";

// Hook exits 0 and writes nothing when tool_name is not 'Task'.
test("exits for non task tool", (t) => {
  const dir = tempDir(t);
  const env = { PAIRINGBUDDY_DIR: dir, PAIRINGBUDDY_SOLO: "true" };
  const stdinPayload = { tool_name: "Read", tool_input: { file_path: "some/file.py" } };

  const result = runHook(env, stdinPayload);

  assert.equal(result.status, 0);
  const soloStatusFiles = readdirSync(dir).filter((name) => name.startsWith("solo-status"));
  assert.deepEqual(soloStatusFiles, [], `Expected no solo-status files, found: ${soloStatusFiles}`);
});
