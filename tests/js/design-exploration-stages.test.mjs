import assert from "node:assert/strict";
import { test } from "node:test";

test("one exploration runs design-domain then design-build then design-gallery, each starting one agent once", () => {
  assert.fail("not implemented: stage-order-domain-build-gallery");
});

test("when design-domain has no valid result design-build and design-gallery do not start", () => {
  assert.fail("not implemented: stage-order-stops-on-failure");
});

test("design-domain starts design-ux-explorer with a paths block and a schema and takes a matching result", () => {
  assert.fail("not implemented: domain-stage-agent-and-schema");
});

test("design-build starts design-ux-visual-builder with a paths block and a schema and takes a matching result", () => {
  assert.fail("not implemented: build-stage-agent-and-schema");
});

test("design-gallery starts design-ux-gallery-generator with a paths block and a schema and takes a matching result", () => {
  assert.fail("not implemented: gallery-stage-agent-and-schema");
});

test("a stage return that does not match the schema is asked again and is not passed on as a result", () => {
  assert.fail("not implemented: stage-rejects-schema-mismatch");
});
