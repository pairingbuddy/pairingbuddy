// In a repo pb works in, the gate denies a session's own gh call that posts a comment or review under the human's account:
// pb posts a comment only after the human approved its exact text at the publish question.
import "./isolated-tmpdir.mjs";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { fakeRepo } from "./d17-repos.mjs";
import { fixture, runGate } from "./gate-harness.mjs";

const originConfig = (url) => `[remote "origin"]\n\turl = ${url}\n`;

async function gate(cwd, command) {
  const payload = { ...fixture("pretooluse-workflow-agent-bash.json"), cwd, session_id: "comment-1", tool_name: "Bash", tool_input: { command }, permission_mode: "auto" };
  delete payload.agent_id;
  delete payload.agent_type;
  const { stdout } = await runGate(payload, { processCwd: cwd });
  return stdout === "" ? null : JSON.parse(stdout).hookSpecificOutput;
}

test("a session's gh pr comment in a repo pb works in is denied, and the reason says only the human can post it", async () => {
  const cwd = fakeRepo({ config: originConfig("git@github.com:acme/app.git") });
  mkdirSync(join(cwd, ".pairingbuddy"), { recursive: true });

  const result = await gate(cwd, "gh pr comment 12 --body 'Merge after #11.'");

  assert.equal(result?.permissionDecision, "deny");
  assert.match(result.permissionDecisionReason, /only the human/);
});
