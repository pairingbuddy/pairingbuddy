import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readRecords } from "../../shared-node/control-session.mjs";

const SESSION_START = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "hooks", "session-start.mjs");

test("start record stores the session cwd", () => {
  const home = mkdtempSync(join(tmpdir(), "session-records-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "session-records-cwd-"));
  const env = { ...process.env, HOME: home, PAIRINGBUDDY_SOLO: "", PAIRINGBUDDY_GATE_POLICY: "", CLAUDE_CODE_ENTRYPOINT: "" };

  try {
    // The hook process runs elsewhere, so only the payload can name the session's folder.
    spawnSync("node", [SESSION_START], { cwd: home, env, input: JSON.stringify({ session_id: "s1", cwd, source: "startup" }), encoding: "utf8" });

    const records = readRecords({ dir: join(home, ".pairingbuddy", "control", "records") });
    assert.equal(records.find((record) => record.session_id === "s1")?.cwd, cwd, "the session-start record stores the hook payload's cwd");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("done record stores the session cwd and the wake runs there", () => {
  assert.fail("not implemented: the done record must store the Stop hook cwd, and a routed task must wake the session in that folder");
});
