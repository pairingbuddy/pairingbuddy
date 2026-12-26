import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const PLUGIN_ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");

test("each exploration is critiqued by design-ux-critic before the gallery", () => {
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
});
