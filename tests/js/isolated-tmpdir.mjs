// Session pointers live under os.tmpdir() and are keyed by session id, and the fixtures share their ids. Node runs
// test files in parallel, so each file imports this first and gets a temp root of its own, which also keeps
// test pointers out of the real one. Spawned hooks inherit it through TMPDIR.
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "pb-js-tests-")));
process.env.TMPDIR = dir;
// A run inside a Claude Code session inherits the installed plugin's root, which would make this checkout's gate match
// that copy's CLI. A test that needs a plugin root sets it itself.
delete process.env.CLAUDE_PLUGIN_ROOT;
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
