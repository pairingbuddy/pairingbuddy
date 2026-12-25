// The list of allowed folders is the human's: in every session, with or without a repo pb works in, the gate refuses an
// agent's write to it and its pb human allow-folder call. pb human allow-folder is how the human changes it.
import "./isolated-tmpdir.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "./pb-in-process.mjs";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { fakeRepo, scratchDir } from "./d17-repos.mjs";
import { fixture, runGate } from "./gate-harness.mjs";

const CLI = fileURLToPath(new URL("../../cli/pb.mjs", import.meta.url));
const originConfig = (url) => `[remote "origin"]\n\turl = ${url}\n`;

function user() {
  const home = scratchDir("pb-home-");
  return { home, env: { HOME: home, XDG_CONFIG_HOME: join(home, ".config") }, list: join(home, ".config", "pairingbuddy", "allowed-folders.json") };
}

let sessions = 0;
async function gate(cwd, env, tool, toolInput) {
  const payload = { ...fixture("pretooluse-workflow-agent-bash.json"), cwd, session_id: `allow-${++sessions}`, tool_name: tool, tool_input: toolInput, permission_mode: "auto" };
  delete payload.agent_id;
  delete payload.agent_type;
  const { stdout } = await runGate(payload, { processCwd: cwd, env });
  return stdout === "" ? null : JSON.parse(stdout).hookSpecificOutput;
}

describe("the allowed folders list in the gate", { concurrency: 4 }, () => {
  test("no agent writes it, by tool, shell or link", async () => {
    const { home, env, list } = user();
    const cwd = scratchDir("pb-cwd-");
    mkdirSync(join(home, ".config", "pairingbuddy"), { recursive: true });
    symlinkSync(join(home, ".config", "pairingbuddy"), join(cwd, "alias"));
    const calls = [
      ["Write", { file_path: list, content: "{}" }],
      ["Edit", { file_path: join(cwd, "alias", "allowed-folders.json"), old_string: "a", new_string: "b" }],
      ["Bash", { command: `echo '{}' > ${list}` }],
      ["Bash", { command: "cd ~/.config && cp /tmp/x.json pairingbuddy/allowed-folders.json" }],
      ["Bash", { command: "rm -rf ~/.config/pairingbuddy" }],
    ];
    for (const [tool, input] of calls) {
      const result = await gate(cwd, env, tool, input);
      assert.equal(result?.permissionDecision, "deny", JSON.stringify(input));
      assert.match(result.permissionDecisionReason, /\/pb-questions allow/);
    }
    assert.equal(await gate(cwd, env, "Bash", { command: "cat ~/.config/pairingbuddy/allowed-folders.json; mkdir -p ~/.config/tool" }), null);
  });

  test("no agent runs pb human allow-folder, however it is spelled; a mention is left alone", async () => {
    const { env } = user();
    const cwd = scratchDir("pb-cwd-");
    for (const command of [`node ${CLI} human allow-folder add /tmp`, ".pairingbuddy/bin/pb human allow-folder add /tmp", `bash -c "node ${CLI} human 'allow-folder' add /tmp"`, `v=human; node ${CLI} $v allow-folder add /tmp`]) {
      assert.equal((await gate(cwd, env, "Bash", { command }))?.permissionDecision, "deny", command);
    }
    assert.equal(await gate(cwd, env, "Bash", { command: "grep -rn 'human allow-folder' ." }), null);
  });

  test("a folder the human allowed takes the session's writes", async () => {
    const { home, env } = user();
    const work = fakeRepo({ config: originConfig("git@github.com:acme/private-app.git") });
    mkdirSync(join(work, ".pairingbuddy"));
    const notes = fakeRepo({ config: originConfig("https://github.com/acme/notes.git") });
    const append = { command: `echo x >> ${notes}/a.md` };
    assert.equal((await gate(work, env, "Bash", append))?.permissionDecision, "deny");
    const added = spawnSync(process.execPath, [CLI, "human", "allow-folder", "add", notes], { cwd: home, env: { ...process.env, ...env }, encoding: "utf8" });
    assert.equal(added.status, 0, added.stderr);
    assert.equal(await gate(work, env, "Bash", append), null);
    assert.equal(await gate(work, env, "Write", { file_path: join(notes, "a.md"), content: "x" }), null);
  });
});

describe("pb human allow-folder", () => {
  const pb = (env, cwd, ...args) => spawnSync(process.execPath, [CLI, "human", "allow-folder", ...args], { cwd, env: { ...process.env, ...env }, encoding: "utf8" });

  test("adds, lists and removes a folder from anywhere, with ~ and relative paths", () => {
    const { home, env } = user();
    mkdirSync(join(home, "Notes 📥"));
    assert.deepEqual(JSON.parse(pb(env, home, "add", "~/Notes 📥").stdout).folders, [join(home, "Notes 📥")]);
    assert.deepEqual(JSON.parse(pb(env, home, "list").stdout).folders, [join(home, "Notes 📥")]);
    assert.deepEqual(JSON.parse(pb(env, home, "remove", "Notes 📥").stdout).folders, []);
  });

  test("refuses the whole disk, the home folder, a file and a folder that is not there", () => {
    const { home, env } = user();
    for (const path of ["/", home, join(home, "missing"), CLI]) {
      const result = pb(env, home, "add", path);
      assert.equal(result.status, 1, path);
    }
  });
});
