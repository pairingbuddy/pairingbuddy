// Scenario: depends-on-lines. decompose-tracer-bullets writes Depends on lines and a declared dependency reaches the returned output.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const decomposerPrompt = readFileSync(new URL("../../agents/decompose-tracer-bullets.md", import.meta.url), "utf8");

test("decompose-tracer-bullets instructs a Depends on line for each tracer that needs another one's code and none for tracers that only follow in order", () => {
  const writeWhenNeedsCode = "Write a `Depends on:` line for each TB that needs another TB's code.";
  const omitWhenOnlyOrder = "Write no `Depends on:` line for a TB that only follows another in order.";

  assert.ok(
    decomposerPrompt.includes(writeWhenNeedsCode),
    `the prompt says a tracer gets a Depends on line when it needs another tracer's code: ${writeWhenNeedsCode}`,
  );
  assert.ok(
    decomposerPrompt.includes(omitWhenOnlyOrder),
    `the prompt says tracers that only follow in order get no Depends on line: ${omitWhenOnlyOrder}`,
  );
});

test("a dependency the decomposer declares for tracer TB-2 on TB-1 is carried in the plan-tracers returned output", () => {
  throw new Error("not implemented: declared dependency in returned output");
});

test("a tracer that declares no dependency has none in the plan-tracers returned output", () => {
  throw new Error("not implemented: no dependency none returned");
});

test("the dependency-truth lens prompt is given the declared dependencies so it can test them against the real code", () => {
  throw new Error("not implemented: dependency-truth lens sees dependency");
});
