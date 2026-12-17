import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";

import { runHook } from "./helpers/run-hook.mjs";
import { tempDir } from "./helpers/sandbox.mjs";

// Hook exits 0 and writes nothing when PAIRINGBUDDY_SOLO is absent, 'false', or empty.
const SOLO_VALUES = { absent: undefined, false: "false", empty: "" };

for (const [id, soloEnvValue] of Object.entries(SOLO_VALUES)) {
  test(`exits when solo env not active: ${id}`, (t) => {
    const dir = tempDir(t);
    const env = { PAIRINGBUDDY_DIR: dir };
    if (soloEnvValue !== undefined) env.PAIRINGBUDDY_SOLO = soloEnvValue;

    const result = runHook(env);

    assert.equal(result.status, 0);
    const soloStatusFiles = readdirSync(dir).filter((name) => name.startsWith("solo-status"));
    assert.deepEqual(soloStatusFiles, [], `Expected no solo-status files, found: ${soloStatusFiles}`);
  });
}
