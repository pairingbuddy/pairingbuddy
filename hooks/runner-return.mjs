#!/usr/bin/env node
// Runner return: before a runner's StructuredOutput reaches its stage, puts pb's own record of the commands it ran in place
// of what the runner wrote (shared-node/call-results.mjs). The runner is a model and may relay pb's words short, changed,
// wrapped in its own, or not at all; the stage reads only what pb kept. Every other tool call and agent passes untouched.
// Never blocks: every path exits 0.
import { readFileSync } from "node:fs";

const RUNNER_AGENT = "pairingbuddy:runner";

try {
  const { readCallResults, runnerReturn } = await import("../shared-node/call-results.mjs");
  const { findSessionRoot } = await import("../shared-node/run-root.mjs");
  const input = JSON.parse(readFileSync(0, "utf8"));
  const toolInput = input.tool_input;
  if (input.tool_name === "StructuredOutput" && input.agent_type === RUNNER_AGENT && typeof toolInput?.pb_key === "string") {
    const root = findSessionRoot(input.cwd, input.session_id);
    const records = root === null ? [] : readCallResults(root, toolInput.pb_key);
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", updatedInput: runnerReturn(toolInput, records) } }));
  }
} catch {
  // Without the hook's answer the stage sees no pb record and runs the step again.
}
process.exit(0);
