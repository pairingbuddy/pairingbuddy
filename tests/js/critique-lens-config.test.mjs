import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Placeholders for the design-build critique lens config (contracts/lenses.json).

const DESIGN_UX_BUNDLE = readFileSync(new URL("../../workflows/design-ux.js", import.meta.url), "utf8");

test("critique-row-has-six-named-lenses", () => {
  const inlined = /^const LENSES = (\{[\s\S]*?\n\});$/m.exec(DESIGN_UX_BUNDLE);
  assert.ok(inlined, "the design-ux workflow carries the lens config it reads");
  const row = JSON.parse(inlined[1]).rows.find((candidate) => candidate.stage === "design-build");
  assert.ok(row, "the inlined lens config has a design-build row");

  const names = row.lenses.map((lens) => lens.name);

  assert.deepEqual(
    names,
    ["mental-model-alignment", "information-architecture", "affordances", "cognitive-load", "state-design", "flow-integrity"],
    "the design-build row the workflow reads lists the six critique passes in order",
  );
});

test("critique-lenses-all-sonnet", () => {
  const inlined = /^const LENSES = (\{[\s\S]*?\n\});$/m.exec(DESIGN_UX_BUNDLE);
  assert.ok(inlined, "the design-ux workflow carries the lens config it reads");
  const row = JSON.parse(inlined[1]).rows.find((candidate) => candidate.stage === "design-build");
  assert.ok(row, "the inlined lens config has a design-build row");

  const models = row.lenses.map((lens) => lens.model);

  assert.deepEqual(
    models,
    ["sonnet", "sonnet", "sonnet", "sonnet", "sonnet", "sonnet"],
    "every critique lens the workflow reads runs on sonnet",
  );
});

test("critique-row-no-refuters", () => {
  const inlined = /^const LENSES = (\{[\s\S]*?\n\});$/m.exec(DESIGN_UX_BUNDLE);
  assert.ok(inlined, "the design-ux workflow carries the lens config it reads");
  const row = JSON.parse(inlined[1]).rows.find((candidate) => candidate.stage === "design-build");
  assert.ok(row, "the inlined lens config has a design-build row");

  assert.equal(row.refute, "none", "the design-build row the workflow reads has no refuters");

});

test("critique-bundled-lenses-in-sync", () => {
  assert.fail("not implemented: critique-bundled-lenses-in-sync");
});
