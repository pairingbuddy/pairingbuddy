// Points CLAUDE_PLUGIN_ROOT at another copy of pb before the gate loads, as when the session's plugin is one checkout and
// the pb under test is another. The other copy is a link to this checkout, so it reads the same contracts under a path
// that is not this pb's own. Import it before anything that loads shared-node/gate-rules.mjs.
import { mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "pb-other-plugin-")));
export const OTHER_PLUGIN_ROOT = join(dir, "other-pb");
symlinkSync(fileURLToPath(new URL("../..", import.meta.url)), OTHER_PLUGIN_ROOT);
process.env.CLAUDE_PLUGIN_ROOT = OTHER_PLUGIN_ROOT;
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
