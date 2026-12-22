import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { keyInPrompt, runScript } from "./harness.mjs";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";

const PLUGIN_ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const PB_USAGE_EXIT = 2;

// The words after `node <pb.mjs>` of every command a stage hands its runner when the design agent returns a valid result.
async function stageCommands(stage) {
  const agent = async (prompt, opts) =>
    opts.agentType === "pairingbuddy:runner"
      ? { pb_key: keyInPrompt(prompt), cli_exit_code: 0, cli_output: JSON.stringify({ ok: true, finished: true, committed: true }) }
      : { pb_key: keyInPrompt(prompt), ambiguity: "", notes: "", commit_subject: "design: explore", files_changed: [] };
  const args = { attempt: 1, pluginRoot: PLUGIN_ROOT, task: { description: "design a booking app" } };

  const { calls } = await runScript(join(PLUGIN_ROOT, "workflows", `${stage}.js`), { args, agent });

  return calls
    .filter(({ opts }) => opts.agentType === "pairingbuddy:runner")
    .flatMap(({ prompt }) => prompt.split("<commands>\n")[1].split("\n</commands>")[0].split("\n"))
    .map((line) => line.slice(line.indexOf("pb.mjs") + "pb.mjs".length).replace(/^'/, "").trim());
}

test("design stage commands for a valid return are all commands pb accepts", async (t) => {
  const repo = mkdtempSync(join(tmpdir(), "pb-design-commands-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q"], { cwd: repo });
  const refusedAsUsage = [];

  for (const stage of ["design-domain", "design-build", "design-gallery"]) {
    const commands = await stageCommands(stage);
    assert.notEqual(commands.length, 0, `${stage} gives pb at least one command`);
    for (const words of commands) {
      const run = spawnSync(process.execPath, [join(PLUGIN_ROOT, "cli", "pb.mjs"), ...words.split(" ")], { cwd: repo, encoding: "utf8" });
      // Any other refusal is about the state of this empty repo, not about the command itself.
      if (run.status === PB_USAGE_EXIT) refusedAsUsage.push(`${stage}: ${words}`);
    }
  }

  assert.deepEqual(refusedAsUsage, [], "pb refuses none of the stages' commands as a usage error");
});

test("the run designing-ux opens lets design-domain design-build and design-gallery start under the gate", () => {
  assert.fail("not implemented yet: the opened run is a pb run kind and the gate allows the three design stages");
});
