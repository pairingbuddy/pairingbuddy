// The planning skill's fresh-plan workflow runs the brainstorm-requirements agent before solidify-architecture.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sentencesSaying } from "./skill-router.mjs";

const SKILL = fileURLToPath(new URL("../../skills/planning/SKILL.md", import.meta.url));

test("planning-runs-brainstorm-agent", () => {
  const text = readFileSync(SKILL, "utf8");
  const workflow = /^## Workflow\n([\s\S]*?)(?=^## )/m.exec(text)?.[1] ?? "";

  // A function name without a leading underscore is an agent call: brainstorm_requirements is brainstorm-requirements.
  sentencesSaying("the fresh plan runs the brainstorm agent before solidify_architecture", workflow, /agents in order: brainstorm_requirements, solidify_architecture\b/);
  assert.doesNotMatch(text, /(?<![A-Za-z])_brainstorm_requirements\b/, "skills/planning/SKILL.md still makes brainstorm_requirements an orchestrator function, not an agent call");
  assert.doesNotMatch(text, /\bbrainstorming\b`? skill/i, "skills/planning/SKILL.md still tells the session to run a brainstorming skill");
});
