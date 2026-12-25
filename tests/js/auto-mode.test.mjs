// Auto mode, "no human answers in this session", has one definition (shared-node/auto-mode.mjs), and every reader uses it:
// the hooks read the session's permission mode, the CLI the mode the gate hook recorded on the ledger.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { autoRunOf, isAutoMode, isClaudeP } from "../../shared-node/auto-mode.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

test("auto mode is Claude Code's auto permission mode, the auto gate policy, claude -p, or a Solo run", () => {
  assert.equal(isAutoMode("auto", {}), true);
  assert.equal(isAutoMode("default", { PAIRINGBUDDY_GATE_POLICY: "auto" }), true);
  assert.equal(isAutoMode(undefined, { CLAUDE_CODE_ENTRYPOINT: "sdk-cli" }), true);
  assert.equal(isAutoMode("acceptEdits", { PAIRINGBUDDY_SOLO: "true" }), true);
});

test("any other mode, with none of those set, has a human who answers", () => {
  for (const mode of ["default", "acceptEdits", "plan", "", undefined]) assert.equal(isAutoMode(mode, { CLAUDE_CODE_ENTRYPOINT: "cli" }), false);
});

test("the CLI reads only the verdict the gate hook recorded on the ledger, never its own env", () => {
  assert.equal(autoRunOf({ policy: { mode: "auto", source: "permission_mode" } }), true);
  assert.equal(autoRunOf({ policy: { mode: "default", source: "permission_mode" } }), false);
  assert.equal(autoRunOf(null), false);
});

const sources = (folder) =>
  readdirSync(join(REPO, folder))
    .filter((name) => /\.(mjs|ts|tsx)$/.test(name) && !name.includes(".test."))
    .map((name) => ({ name: `${folder}/${name}`, text: readFileSync(join(REPO, folder, name), "utf8") }));

test("no reader keeps its own definition of auto mode", () => {
  const own = [...sources("hooks"), ...sources("shared-node"), ...sources("cli")]
    .filter(({ name }) => name !== "shared-node/auto-mode.mjs")
    .filter(({ text }) => /noHumanAnswers|isAutoRun|permission_mode\s*===\s*"auto"|policy\??\.mode\s*[!=]==\s*"auto"|PAIRINGBUDDY_GATE_POLICY === "auto"|[!=]==\s*"sdk-cli"/.test(text))
    .map(({ name }) => name);
  assert.deepEqual(own, []);
});

test("shared claude -p reader is true only for the sdk-cli entrypoint", () => {
  assert.equal(isClaudeP({ CLAUDE_CODE_ENTRYPOINT: "sdk-cli" }), true);
  assert.equal(isClaudeP({ CLAUDE_CODE_ENTRYPOINT: "cli" }), false);
  assert.equal(isClaudeP({}), false);
});
