import assert from "node:assert/strict";
import { test } from "node:test";

test("designing-ux skill starts the design-domain workflow with the args the runner reads", () => {
  assert.fail("not implemented yet: skill starts design-domain with task, pluginRoot, attempt, name, outputPath, stateDir and openingAnswers");
});

test("designing-ux skill starts design-build and design-gallery the same way and calls no design agent directly", () => {
  assert.fail("not implemented yet: skill starts design-build and design-gallery, with no direct agent call");
});

test("designing-ux skill stops the exploration when a stage returns a stopReason", () => {
  assert.fail("not implemented yet: a stage with a stopReason or no start ends the exploration");
});

test("designing-ux skill writes the design-domain output to domain-spec.json before later steps read it", () => {
  assert.fail("not implemented yet: design-domain output is written to domain-spec.json");
});

test("designing-ux skill writes design-build and design-gallery outputs to config.json and the gallery output", () => {
  assert.fail("not implemented yet: design-build output is written to config.json and gallery output is written");
});

test("designing-ux skill re-runs domain and visual iteration through the stages at the next attempt", () => {
  assert.fail("not implemented yet: re-runs go through design-domain or design-build at the next attempt");
});
