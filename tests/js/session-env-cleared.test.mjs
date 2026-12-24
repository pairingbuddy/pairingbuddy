// A test run inside a Claude Code session must not inherit the session variables that change what pb does: the shared
// JS test setup, the in-process pb runner and the JS pool's node environment all clear them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SETUP = new URL("./isolated-tmpdir.mjs", import.meta.url).href;
const RUNNER = new URL("./pb-in-process.mjs", import.meta.url).href;
const NAMES = ["CLAUDE_PLUGIN_ROOT", "CLAUDE_CODE_ENTRYPOINT", "PAIRINGBUDDY_GATE_POLICY", "PAIRINGBUDDY_SOLO"];
// PB_KEPT shows each side still passes on the rest of the environment.
const INHERITED = { ...process.env, ...Object.fromEntries([...NAMES, "PB_KEPT"].map((name) => [name, "inherited"])) };
const KEPT = JSON.stringify([...NAMES, "PB_KEPT"]);

const printed = (command, args) => JSON.parse(execFileSync(command, args, { cwd: ROOT, env: INHERITED, encoding: "utf8" }));

test("the shared JS test setup and the JS pool's node environment both drop CLAUDE_PLUGIN_ROOT, CLAUDE_CODE_ENTRYPOINT, PAIRINGBUDDY_GATE_POLICY and PAIRINGBUDDY_SOLO", () => {
  const keptAfter = (module) => printed(process.execPath, ["--import", module, "-e", `console.log(JSON.stringify(${KEPT}.filter((n) => n in process.env)))`]);
  const afterSetup = keptAfter(SETUP);
  const afterRunner = keptAfter(RUNNER);
  const poolEnv = printed("python3", ["-B", "-c", `import json\nfrom tests.js_suite import _node_env\nenv = _node_env(None, "t")\nprint(json.dumps([n for n in ${KEPT} if n in env]))`]);

  assert.deepEqual(afterSetup, ["PB_KEPT"], "the shared setup keeps none of the session variables");
  assert.deepEqual(afterRunner, ["PB_KEPT"], "a file that only loads the in-process runner keeps none of them");
  assert.deepEqual(poolEnv, ["PB_KEPT"], "the pool's node environment keeps none of the session variables");
});
