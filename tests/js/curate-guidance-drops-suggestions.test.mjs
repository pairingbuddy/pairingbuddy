// Scenario curate-guidance-drops-suggestions: guidance curation drops task-scoped suggestions at the next task.
// Structural checks over skills/curating-guidance/SKILL.md and the human-guidance schema. Placeholders only.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sentencesSaying } from "./skill-router.mjs";

const SKILL = new URL("../../skills/curating-guidance/SKILL.md", import.meta.url);
const SCHEMA = new URL("../../contracts/schemas/human-guidance.schema.json", import.meta.url);

// Body of the section under `heading`, up to the next heading of the same or a higher level.
function sectionOf(markdown, heading) {
  const level = heading.match(/^#+/)[0].length;
  const lines = markdown.split("\n");
  const start = lines.indexOf(heading);
  assert.notEqual(start, -1, `skills/curating-guidance/SKILL.md has no "${heading}" section`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => {
    const m = l.match(/^(#+) /);
    return m && m[1].length <= level;
  });
  return (end === -1 ? rest : rest.slice(0, end)).join("\n");
}

describe("curate-guidance-drops-suggestions", () => {
  test("curate-guidance-drops-task-scoped-entries", () => {
    const skill = readFileSync(SKILL, "utf8");

    const classify = sectionOf(skill, "## Conversation");
    sentencesSaying("classifying drops task_scoped entries without asking", classify, /`task_scoped: true`/, /dropped without asking/i);

    const silent = sectionOf(skill, "## When No Human Can Answer");
    sentencesSaying("the no-human path removes task_scoped entries", silent, /drop/i, /`task_scoped: true`/);
    sentencesSaying("the no-human path leaves persistent entries as they stand", silent, /keep every persistent entry unchanged/i);
  });

  test("curate-guidance-input-schema-matches-marking", () => {
    // task_scoped is in both the skill's input and the schema: boolean, optional.
    const skill = readFileSync(SKILL, "utf8");
    const schema = JSON.parse(readFileSync(SCHEMA, "utf8"));

    const input = sectionOf(skill, "## Input");
    sentencesSaying("the input marks task_scoped optional", input, /optionally/i, /`task_scoped`/);
    assert.match(skill, /`task_scoped: true`/, "the skill must use task_scoped as a boolean");

    const entry = schema.properties.guidance.items;
    assert.equal(entry.properties?.task_scoped?.type, "boolean", "the canonical task_scoped must be a boolean");
    assert.ok(!(entry.required ?? []).includes("task_scoped"), "the canonical task_scoped must not be required");
  });
});
