// Scenario: fix-twice. A bug fix covers the reported case and the family of cases it uncovers: the scenarios for a bug fix
// name each sibling site that shares the mechanism, with a test case for it, or say what was searched and why none matched.
import { test } from "node:test";
import assert from "node:assert/strict";

import { fileURLToPath } from "node:url";

import { scenariosProblem } from "../../shared-node/handoffs.mjs";
import { nextAction } from "../../shared-node/next-action.mjs";
import { loadStages } from "../../shared-node/stages.mjs";

const reported = { scenario_id: "crash", description: "the reported crash", test_cases: [{ test_case_id: "empty-name-no-crash", description: "an empty name does not crash" }] };

test("bug-fix-scenarios-with-no-family-and-no-reason-are-refused", () => {
  const result = { scenarios: [reported] };

  const problem = scenariosProblem(result, "bug_fix");

  assert.match(problem ?? "", /family/, "the refusal names the missing family");
  assert.match(problem ?? "", /family_none_reason/, "the refusal names the way out when there is none");
});

test("a-family-member-whose-test-case-the-scenarios-do-not-list-is-refused", () => {
  const result = { scenarios: [reported], family: [{ site: "the rename verb", why: "it trims the same name the same way", test_case_ids: ["rename-empty-name-no-crash"] }] };

  const problem = scenariosProblem(result, "bug_fix");

  assert.match(problem ?? "", /the rename verb/, "the refusal names the member with no test case");
});

test("a-family-with-a-test-case-each-or-a-stated-reason-for-none-passes-and-other-task-types-are-not-asked", () => {
  const sibling = { scenario_id: "rename", description: "the same trim in rename", test_cases: [{ test_case_id: "rename-empty-name-no-crash", description: "rename with an empty name does not crash" }] };
  const covered = { scenarios: [reported, sibling], family: [{ site: "the rename verb", why: "it trims the same name the same way", test_case_ids: ["rename-empty-name-no-crash"] }] };
  const none = { scenarios: [reported], family: [], family_none_reason: "searched every caller of trimName and every verb that reads a name: only create trims it" };

  assert.equal(scenariosProblem(covered, "bug_fix"), null, "each member has its test case");
  assert.equal(scenariosProblem(none, "bug_fix"), null, "the search found none and says so");
  assert.equal(scenariosProblem({ scenarios: [reported] }, "new_feature"), null, "a new feature has no family to name");
  assert.equal(scenariosProblem({ scenarios: [reported] }), null, "an unknown task type is not asked");
});

// The scenarios stage must know the task type before its first try, so a bug fix's family is asked for at once.
test("the scenarios stage starts with the run's task type in its args", () => {
  const pluginRoot = fileURLToPath(new URL("../..", import.meta.url));
  const stage = { name: "code-scenarios", status: "active", runId: null, attempt: 1, startedAt: new Date().toISOString() };
  const ledger = { taskType: "bug_fix", task: "fix the crash", stage, stages: [], gates: {}, tests: {}, stop: null, needsHuman: null, spend: { agents: 0, tokens: 0, tokensKnown: false } };

  const action = nextAction(loadStages(pluginRoot), ledger, "/repo", pluginRoot);

  const args = JSON.parse(/with the args (\{.*?\})\./.exec(action)?.[1] ?? "null");
  assert.equal(args?.taskType, "bug_fix", action);
});
