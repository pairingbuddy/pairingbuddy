// Session pointers live under os.tmpdir() and are keyed by session id, and the fixtures share their ids. Node runs
// test files in parallel, so each file imports this first and gets a temp root of its own, which also keeps
// test pointers out of the real one. Spawned hooks inherit it through TMPDIR.
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "pb-js-tests-")));
process.env.TMPDIR = dir;
// A run inside a Claude Code session inherits the installed plugin's root, which would make this checkout's gate match
// that copy's CLI, and variables that tell pb no human answers. A test that needs one of these sets it itself.
for (const name of ["CLAUDE_PLUGIN_ROOT", "CLAUDE_CODE_ENTRYPOINT", "PAIRINGBUDDY_GATE_POLICY", "PAIRINGBUDDY_SOLO"]) delete process.env[name];
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
