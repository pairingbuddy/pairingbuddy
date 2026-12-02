// What one stage hands the next, checked where it is made: a return the next stage cannot use is refused by the stage
// that produced it, which asks again inside its own tries, so the next stage never starts on nothing.
// No imports, no Node APIs. Each export sits alone at the start of a line so a bundler can inline this file by stripping `export `.

// The test cases a scenarios return lists, counted over every scenario; a scenario that is no object, or has no
// test_cases list, adds none.
export function scenarioCaseCount(scenarios) {
  if (!Array.isArray(scenarios)) return 0;
  return scenarios.reduce((sum, scenario) => sum + (Array.isArray(scenario?.test_cases) ? scenario.test_cases.length : 0), 0);
}

// Why the tests stage cannot write tests from this scenarios return, in plain words, or null when it can. A bug fix is
// fixed twice: for the reported case and for its family, so its return must also name the family (familyProblem).
export function scenariosProblem(result, taskType) {
  if (scenarioCaseCount(result?.scenarios) === 0) return 'the scenarios step returned no test cases, so the tests step would have nothing to write tests from';
  return taskType === 'bug_fix' ? familyProblem(result) : null;
}

const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

// Why a bug fix's scenarios do not cover the bug's family, or null when they do: each sibling site that shares the
// bug's mechanism is listed under family with a test case, or family_none_reason says what was searched and why none matched.
export function familyProblem(result) {
  const family = Array.isArray(result?.family) ? result.family : [];
  if (family.length === 0 && isBlank(result?.family_none_reason)) {
    return 'the scenarios for a bug fix name no family: list under family each other place the same mechanism can fail, with a test case for it, or say in family_none_reason what you searched and why nothing matched';
  }
  const listed = new Set((Array.isArray(result?.scenarios) ? result.scenarios : []).flatMap((scenario) => (Array.isArray(scenario?.test_cases) ? scenario.test_cases.map((testCase) => testCase?.test_case_id) : [])));
  const untested = family.filter((member) => {
    const ids = Array.isArray(member?.test_case_ids) ? member.test_case_ids : [];
    return ids.length === 0 || ids.some((id) => !listed.has(id));
  });
  if (untested.length === 0) return null;
  const sites = untested.map((member) => (isBlank(member?.site) ? 'a member with no site' : member.site)).join('; ');
  return `the family of this bug fix lists places with no test case in the scenarios: ${sites}. Give each one a test case in the scenarios and name its test_case_id`;
}
