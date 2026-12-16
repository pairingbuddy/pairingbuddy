// Scenario: sequence-tasks-fix-mode. sequence-tasks can run as the fixer on a plan it wrote, within the plan-sequence contract.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const DOC = readFileSync(new URL("../../agents/sequence-tasks.md", import.meta.url), "utf8");

test("sequence-tasks-doc-describes-fix-inputs", () => {
  const start = DOC.search(/^#{2,3} .*\bfix/im);
  assert.notEqual(start, -1, "the doc has no section about running as the fixer");
  const body = DOC.slice(start);
  const afterHeading = body.indexOf("\n") + 1;
  const nextHeading = body.slice(afterHeading).search(/^#{1,3} /m);
  const fix = nextHeading === -1 ? body : body.slice(0, afterHeading + nextHeading);

  assert.match(
    fix,
    /read the findings/i,
    "the fix section does not say it reads the findings",
  );
  assert.match(
    fix,
    /(latest|last) kept[^.\n]*sequence[_ ]result/i,
    "the fix section does not say it reads the latest kept sequence result",
  );
  assert.match(
    fix,
    /only what the findings name/i,
    "the fix section does not say it changes only what the findings name",
  );
  assert.match(
    fix,
    /same[^.\n]*(plan-sequence|sequence)[^.\n]*(result|schema)/i,
    "the fix section does not say it returns the same plan-sequence result schema",
  );
});

test("plan-sequence-fix-given-plan-path-and-before-artifact", () => {
  assert.fail("not implemented: the fix prompt names the plan path in its instruction and carries the latest kept sequence_result artifact path among its inputs");
});
