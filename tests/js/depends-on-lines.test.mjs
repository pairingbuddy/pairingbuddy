// Scenario: depends-on-lines. decompose-tracer-bullets writes Depends on lines and a declared dependency reaches the returned output.
import { test } from "node:test";

test("decompose-tracer-bullets instructs a Depends on line for each tracer that needs another one's code and none for tracers that only follow in order", () => {
  throw new Error("not implemented: decomposer instructs depends-on");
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
