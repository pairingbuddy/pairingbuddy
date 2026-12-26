import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { assertAllowed, fixture, runGate } from "./gate-harness.mjs";
import { execFileSync, spawnSync } from "./pb-in-process.mjs";

const PLUGIN_ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");

test("each exploration is critiqued by design-ux-critic before the gallery", async (t) => {
  const skill = readFileSync(join(PLUGIN_ROOT, "skills", "designing-ux", "SKILL.md"), "utf8");
  const loop = /^for name in explorations:\n(?:(?: {4}.*)?\n)+/m.exec(skill);
  const body = loop?.[0] ?? "";
  const build = body.search(/_start_stage\("design-build", name\b/);
  const validation = body.search(/^ +validation = design_ux_validator\(name\b/m);
  const critique = body.search(/^ +critique = design_ux_critic\(name\b/m);
  const gallery = skill.search(/^gallery_output = _start_stage\("design-gallery"/m);

  assert.notEqual(critique, -1, "the per-exploration loop does not critique the exploration with design-ux-critic");
  assert.ok(build !== -1 && build < validation && validation < critique, "the critique does not follow design-build and validation");
  assert.ok(gallery >= loop.index + body.length, "the gallery does not come after every exploration's critique");

  // The loop's critique only happens if the gate lets the session call that agent in its design run.
  const repo = mkdtempSync(join(tmpdir(), "pb-design-critique-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo });
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "start");
  git("checkout", "-q", "-b", "design/booking");
  mkdirSync(join(repo, ".pairingbuddy"));
  writeFileSync(join(repo, ".pairingbuddy", "task.json"), JSON.stringify({ description: "design a booking app" }));
  const opened = spawnSync(process.execPath, [join(PLUGIN_ROOT, "cli", "pb.mjs"), "run", "open", "--kind", "design"], { cwd: repo, encoding: "utf8" });
  assert.equal(opened.status, 0, `pb opens a design run: ${opened.stdout}${opened.stderr}`);

  const gate = await runGate({
    ...fixture("pretooluse-workflow.json"),
    cwd: repo,
    tool_name: "Agent",
    tool_input: { subagent_type: "pairingbuddy:design-ux-critic", description: "critique", prompt: "critique it" },
  });

  assertAllowed(gate);
});
