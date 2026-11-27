import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import * as s4 from "../smoke/s4.mjs";

// A lens agent's transcript as Claude Code records a subagent: a tool_use in an assistant line, its tool_result in a
// user line, and the hook's attachment as a line of its own (type "attachment", hook_success, hookEvent, toolUseID).
const toolUse = (id, name) => ({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input: {} }] } });
const toolResult = (id) => ({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok", is_error: false }] } });
const preHook = (id, tool) => ({
  type: "attachment",
  attachment: { type: "hook_success", hookName: `PreToolUse:${tool}`, toolUseID: id, hookEvent: "PreToolUse", content: "", stdout: "", stderr: "", exitCode: 0, command: "node ${CLAUDE_PLUGIN_ROOT}/hooks/gate-boot.mjs" },
});

function lensAgent(root, name, lines) {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "agent-a1.jsonl"), lines.map((line) => JSON.stringify(line)).join("\n"));
  return { dir, file: "agent-a1.meta.json", meta: { agentType: "pairingbuddy:lens", description: "lens" } };
}

test("s4-lens-hook-check-matches-transcript-shape", () => {
  const root = mkdtempSync(join(tmpdir(), "pb-s4-lens-check-"));
  try {
    const hooked = [
      toolUse("t1", "Read"), preHook("t1", "Read"), toolResult("t1"),
      toolUse("t2", "Grep"), preHook("t2", "Grep"), toolResult("t2"),
      toolUse("t3", "Glob"), preHook("t3", "Glob"), toolResult("t3"),
      toolUse("t4", "StructuredOutput"), toolResult("t4"),
    ];
    const unhooked = [toolUse("t1", "Read"), toolResult("t1"), toolUse("t2", "StructuredOutput"), toolResult("t2")];

    assert.equal(typeof s4.assertLensCallsAllowed, "function", "tests/smoke/s4.mjs must export assertLensCallsAllowed so its check can be tested");
    const counts = s4.assertLensCallsAllowed([lensAgent(root, "hooked", hooked)]);
    assert.deepEqual(counts, { calls: 4, reads: 3, structuredOutputs: 1 }, "each Read, Grep and Glob call with a PreToolUse attachment is accepted and counted");
    assert.throws(() => s4.assertLensCallsAllowed([lensAgent(root, "unhooked", unhooked)]), /never reached the gate's PreToolUse hook/, "a Read call with no PreToolUse attachment fails the check");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
