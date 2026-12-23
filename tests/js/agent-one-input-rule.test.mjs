import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

// The one input rule (Section 7): no agent, nor its contract, speaks of Solo Mode or of a legacy flat-file branch.
const BANNED = [["PAIRINGBUDDY", "SOLO"].join("_"), "## Solo Mode", "With no `<paths>` block", "legacy flat files"];

const ROOT = new URL("../../", import.meta.url);
const AGENTS = readdirSync(new URL("agents/", ROOT))
  .filter((name) => name.endsWith(".md"))
  .map((name) => `agents/${name}`);
const bannedIn = (path) => {
  const text = readFileSync(new URL(path, ROOT), "utf8");
  return BANNED.filter((words) => text.includes(words));
};

test("agents and their contract have no Solo Mode or legacy input branch", () => {
  const found = [...AGENTS, "contracts/agent-config.yaml"].flatMap((path) =>
    bannedIn(path).map((words) => `${path}: ${words}`),
  );

  assert.ok(AGENTS.length > 0, "no agent file was read");
  assert.deepEqual(found, []);
});
