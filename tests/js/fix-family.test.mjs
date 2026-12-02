// Scenario: fix-twice. A bug fix covers the reported case and the family of cases it uncovers: the scenarios for a bug fix
// name each sibling site that shares the mechanism, with a test case for it, or say what was searched and why none matched.
import { test } from "node:test";
import assert from "node:assert/strict";

import { scenariosProblem } from "../../shared-node/handoffs.mjs";

const reported = { scenario_id: "crash", description: "the reported crash", test_cases: [{ test_case_id: "empty-name-no-crash", description: "an empty name does not crash" }] };

test("bug-fix-scenarios-with-no-family-and-no-reason-are-refused", () => {
  const result = { scenarios: [reported] };

  const problem = scenariosProblem(result, "bug_fix");

  assert.match(problem ?? "", /family/, "the refusal names the missing family");
  assert.match(problem ?? "", /family_none_reason/, "the refusal names the way out when there is none");
});
