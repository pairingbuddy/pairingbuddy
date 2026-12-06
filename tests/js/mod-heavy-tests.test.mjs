// A mod test that drives the whole mod through the replay rig takes about 1-3.5 s on an idle machine. pb runs the mod
// suite beside other work, and under that load ten such tests ran past the 5 s default cap and failed with nothing wrong
// (2026-12-05), which would refuse a build step's good work or read as a red suite. Every test that uses the rig takes
// the HEAVY cap (mod/testing/time.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const MOD = fileURLToPath(new URL("../../mod", import.meta.url));
const DECLARATION = /^\s*test\((['"`])((?:\\.|(?!\1).)*)\1,\s*(.*)$/;

test("every mod test that uses the replay rig takes the HEAVY time cap", () => {
  const missing = [];
  for (const name of readdirSync(MOD).filter((file) => file.endsWith(".test.tsx"))) {
    const text = readFileSync(join(MOD, name), "utf8");
    if (!text.includes("testing/replay'")) continue;
    for (const line of text.split("\n")) {
      const found = DECLARATION.exec(line);
      if (found && !/^(?:HEAVY\b|\{\s*\.\.\.HEAVY\b)/.test(found[3])) missing.push(`${name}: ${found[2]}`);
    }
  }
  assert.deepEqual(missing, []);
});
