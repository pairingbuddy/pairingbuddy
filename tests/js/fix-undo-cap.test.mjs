// The fixes' limit is the one stall rule in shared-node/limits.mjs, which the mod reads too: the lens contract keeps no
// cap of its own that could disagree with it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const lenses = JSON.parse(readFileSync(new URL("../../contracts/lenses.json", import.meta.url), "utf8"));

test("the lens contract holds no fix cap beside the one stall rule", () => {
  assert.equal("maxAttempts" in lenses, false, "contracts/lenses.json must not name maxAttempts: STALL_AFTER is the one limit");
});
