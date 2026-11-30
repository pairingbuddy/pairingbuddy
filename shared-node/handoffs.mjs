// What one stage hands the next, checked where it is made: a return the next stage cannot use is refused by the stage
// that produced it, which asks again inside its own tries, so the next stage never starts on nothing.
// No imports, no Node APIs. Each export sits alone at the start of a line so a bundler can inline this file by stripping `export `.

// The test cases a scenarios return lists, counted over every scenario; a scenario that is no object, or has no
// test_cases list, adds none.
export function scenarioCaseCount(scenarios) {
  if (!Array.isArray(scenarios)) return 0;
  return scenarios.reduce((sum, scenario) => sum + (Array.isArray(scenario?.test_cases) ? scenario.test_cases.length : 0), 0);
}

// Why the tests stage cannot write tests from this scenarios return, in plain words, or null when it can.
export function scenariosProblem(result) {
  if (scenarioCaseCount(result?.scenarios) > 0) return null;
  return 'the scenarios step returned no test cases, so the tests step would have nothing to write tests from';
}
