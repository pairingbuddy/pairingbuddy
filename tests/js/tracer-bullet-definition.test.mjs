import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// A planning run sliced a data export by code change ("logger cleanup", "totals + migration", "spike") where the human
// wanted, in order, a command they run locally, the same command on a schedule in an environment, then automatic delivery. pb's definition said "end-to-end" but never what a slice ends in.
// Every place that defines a slice or the tasks in it now says it: a slice ends in something the human runs, sees or uses,
// states that as its demo and entry point, and is never a code change or a layer; tasks follow behaviour, not layers; and
// a slice's verification runs its real entry point.
const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const read = (...parts) => readFileSync(join(ROOT, ...parts), "utf8");
const flat = (text) => text.replace(/\s+/g, " ");

const NEVER = "never a code change, a refactor, a migration on its own, or a layer";
const SCHEMA = JSON.parse(read("contracts", "schemas", "plan-tracer-bullets.schema.json"));
const SLICE = SCHEMA.properties.tracer_bullets.items;

for (const field of ["demo", "entry_point"]) {
  test(`every slice requires a non-empty ${field}`, () => {
    assert.ok(SLICE.required.includes(field), SLICE.required.join(", "));
    assert.equal(SLICE.properties[field].type, "string");
    assert.equal(SLICE.properties[field].minLength, 1);
  });

  for (const file of ["decompose-tracer-bullets.md", "sequence-tasks.md"]) {
    test(`agents/${file} shows ${field} in the slice it reads or writes`, () => {
      assert.match(read("agents", file), new RegExp(`"${field}": "string`));
    });
  }
}

for (const path of [["skills", "decomposing-tracer-bullets", "SKILL.md"], ["skills", "decomposing-tracer-bullets", "reference.md"], ["agents", "decompose-tracer-bullets.md"]]) {
  test(`${path.join("/")} defines a slice by what the human can run at its end, never by code`, () => {
    const text = flat(read(...path)).toLowerCase();
    assert.ok(text.includes(NEVER), `${path.join("/")} lacks: ${NEVER}`);
    assert.ok(text.includes("something the human can run, see or use"), path.join("/"));
  });
}

test("the skill's reference names slicing by code change or by layer as an anti-pattern, with a wrong and a right example", () => {
  const reference = read("skills", "decomposing-tracer-bullets", "reference.md");
  const section = reference.split("### Slicing by Code Change or by Layer")[1]?.split(/\n### /)[0];
  assert.ok(section, "no 'Slicing by Code Change or by Layer' section");
  assert.match(section, /\*\*Wrong:\*\*/);
  assert.match(section, /\*\*Right:\*\*/);
  assert.match(read("skills", "decomposing-tracer-bullets", "SKILL.md"), /Slicing by code change or by layer/);
});

test("the decomposer folds cross-cutting fixes into the slice whose path needs them and follows the order of the human's goal", () => {
  const agent = flat(read("agents", "decompose-tracer-bullets.md"));
  assert.match(agent, /cross-cutting fix/i);
  assert.match(agent, /inside the slice whose path needs it/);
  assert.match(agent, /order the human's own goal implies/);
});

test("the decomposer's proposal leads with what each slice lets the human do, not with the code", () => {
  const review = flat(read("agents", "decompose-tracer-bullets.md").split("### Step 3: Human Review")[1].split("### Step 4")[0]);
  assert.match(review, /Lead each slice with its demo/);
  assert.match(review, /entry point/);
});

test("brainstorming confirms the order the human's goal implies when it is unclear", () => {
  assert.match(flat(read("agents", "brainstorm-requirements.md")), /order the human's own goal implies/);
});

test("the planning skill runs the slice check after the decomposer and sends its problems back", () => {
  const skill = read("skills", "planning", "SKILL.md");
  const workflow = skill.split("## Workflow")[1].split("## Orchestrator Behavior")[0];
  const fresh = workflow.split("# Fresh plan flow")[1];
  // The re-plan branch opens the run and leaves the agents to the plan stage, so only the fresh flow orders them here.
  const decompose = fresh.indexOf("decompose_tracer_bullets(");
  const check = fresh.indexOf("_check_slices(");
  const sequence = fresh.indexOf("sequence_tasks(");
  assert.ok(decompose >= 0 && decompose < check && check < sequence, fresh);
  assert.match(skill, /### Slice Check/);
  assert.match(skill, /plan slices <plan_id>/);
});

test("sequencing splits a slice's tasks by behaviour, never by layer", () => {
  const skill = flat(read("skills", "sequencing-tasks", "SKILL.md") + read("skills", "sequencing-tasks", "reference.md") + read("agents", "sequence-tasks.md"));
  assert.doesNotMatch(skill, /Split by layer/);
  assert.doesNotMatch(skill, /Interface Before Implementation/);
  assert.doesNotMatch(skill, /structure first, then behavior/);
  assert.match(skill, /never one task per layer/);
});

test("a slice's verification task runs its real entry point, not only the tests", () => {
  for (const path of [["skills", "sequencing-tasks", "SKILL.md"], ["skills", "sequencing-tasks", "reference.md"], ["agents", "sequence-tasks.md"]]) {
    assert.match(flat(read(...path)), /runs the slice's entry point/, path.join("/"));
  }
});
