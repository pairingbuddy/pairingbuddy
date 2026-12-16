// Orchestrator skills are prose only: no python fences, no TaskCreate hydration, and the stage loop,
// report and gate stay as prose. Titles are the test case ids from .pairingbuddy/scenarios.json.
// Each describe is one scenario.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const ORCHESTRATORS = ["coding", "planning", "designing-ux"];
const PYTHON_FENCE = /^[ \t]*(```|~~~)[ \t]*python\b/im;
const TASK_HYDRATION = /TaskCreate|hydrat/i;
const HOW_TO_EXECUTE_SECTION = /^## How to Execute This Workflow\n[\s\S]*?(?=^## |(?![\s\S]))/m;
const WORKFLOW_SECTION = /^## Workflow\n[\s\S]*?(?=^## |(?![\s\S]))/m;
const PSEUDOCODE_WORDING = /pseudocode|python/i;

describe("no-pseudocode-fences", () => {
  for (const name of ORCHESTRATORS) {
    test(`no-python-fence-in-${name}`, () => {
      const text = readFileSync(`${ROOT}skills/${name}/SKILL.md`, "utf8");

      assert.doesNotMatch(text, PYTHON_FENCE, `skills/${name}/SKILL.md still has a python fence`);
    });
  }

  test("no-taskcreate-hydration", () => {
    for (const name of ORCHESTRATORS) {
      const text = readFileSync(`${ROOT}skills/${name}/SKILL.md`, "utf8");

      assert.doesNotMatch(text, TASK_HYDRATION, `skills/${name}/SKILL.md still mentions TaskCreate or task hydration`);
    }
  });

  test("how-to-execute-no-pseudocode-wording", () => {
    for (const name of ORCHESTRATORS) {
      const text = readFileSync(`${ROOT}skills/${name}/SKILL.md`, "utf8");
      const section = text.match(HOW_TO_EXECUTE_SECTION)?.[0];

      assert.ok(section?.trim(), `skills/${name}/SKILL.md has no non-empty How to Execute This Workflow section`);
      assert.doesNotMatch(section, PSEUDOCODE_WORDING, `skills/${name}/SKILL.md How to Execute This Workflow still describes Python pseudocode`);
    }
  });

  test("no-pseudocode-wording-anywhere-in-skill", () => {
    for (const name of ORCHESTRATORS) {
      const text = readFileSync(`${ROOT}skills/${name}/SKILL.md`, "utf8");

      assert.doesNotMatch(text, PSEUDOCODE_WORDING, `skills/${name}/SKILL.md still mentions pseudocode or python`);
    }
  });
});

describe("prose-keeps-stage-loop", () => {
  test("coding-stage-loop-prose", () => {
    const text = readFileSync(`${ROOT}skills/coding/SKILL.md`, "utf8");
    const section = text.match(WORKFLOW_SECTION)?.[0];

    assert.ok(section?.trim(), "skills/coding/SKILL.md has no non-empty Workflow section");
    assert.match(
      section,
      /run `pb status --action`, start the stage it names with the Workflow tool, wait for it to end, and run `pb status --action` again/i,
      "the Workflow section does not name the stage loop: pb status --action, start the named stage with the Workflow tool, wait, run it again",
    );
  });

  test("coding-keeps-report-and-gate", () => {
    const text = readFileSync(`${ROOT}skills/coding/SKILL.md`, "utf8");
    const section = text.match(WORKFLOW_SECTION)?.[0];

    assert.ok(section?.trim(), "skills/coding/SKILL.md has no non-empty Workflow section");
    assert.match(
      section,
      /report the result and handle each human gate as the Orchestrator Behavior sections describe/i,
      "the Workflow section does not keep the report and the human gate handling",
    );
  });

  test("planning-designing-keep-gates", () => {
    const agentOrder = {
      planning: ["brainstorm_requirements", "solidify_architecture", "decompose_tracer_bullets", "sequence_tasks"],
      "designing-ux": ["design_ux_explorer", "design_ux_architect", "design_ux_visual_builder", "design_ux_validator", "design_ux_critic", "design_ux_gallery_generator"],
    };

    for (const [name, agents] of Object.entries(agentOrder)) {
      const text = readFileSync(`${ROOT}skills/${name}/SKILL.md`, "utf8");
      const section = text.match(WORKFLOW_SECTION)?.[0];

      assert.match(text, /^## Orchestrator Behavior$/m, `skills/${name}/SKILL.md lost its Orchestrator Behavior section`);
      assert.match(text, /^### Human Checkpoints$/m, `skills/${name}/SKILL.md lost its Human Checkpoints section`);
      assert.ok(section?.trim(), `skills/${name}/SKILL.md has no non-empty Workflow section`);

      const positions = agents.map((agent) => section.lastIndexOf(agent));
      assert.ok(positions.every((p) => p >= 0), `skills/${name}/SKILL.md Workflow section does not name every agent: ${agents.join(", ")}`);
      assert.deepEqual(positions, [...positions].sort((a, b) => a - b), `skills/${name}/SKILL.md Workflow section names the agents out of order (by last mention)`);
    }
  });
});
