// Pure rules for the light review: which focuses a change needs.
// No imports: the bundler inlines this file as plain source.

// Reduce a repo-relative directory to a bare form: no leading "./", no trailing "/".
// "" and "." (the repo root) become "".
function normalizeDirectory(directory) {
  let bare = directory;
  while (bare.startsWith("./")) bare = bare.slice(2);
  while (bare.endsWith("/")) bare = bare.slice(0, -1);
  return bare === "." ? "" : bare;
}

function isInsideDirectory(directory, path) {
  const bareDirectory = normalizeDirectory(directory);
  if (bareDirectory === "") return true;
  return normalizeDirectory(path).startsWith(`${bareDirectory}/`);
}

export function ruleFocuses(changedPaths, testConfig, lightReview, matchesGlob) {
  const runners = Object.values(testConfig.runners);
  const isTestFile = (path) =>
    runners.some((runner) => isInsideDirectory(runner.test_directory, path) && matchesGlob(runner.file_pattern, path));
  const kinds = changedPaths.map((path) => (isTestFile(path) ? lightReview.rule.test : lightReview.rule.production));
  return lightReview.catalog.map((entry) => entry.name).filter((name) => kinds.includes(name));
}

export function settleFocuses(ruleFocusNames, changes, lightReview) {
  const hasReason = (change) => typeof change.reason === "string" && change.reason.trim() !== "";
  const inCatalog = (change) => lightReview.catalog.some((entry) => entry.name === change.focus);
  const rejectionOf = (change) => {
    if (!hasReason(change)) return "a change needs a reason";
    if (!inCatalog(change)) return "a focus must be in the catalog";
    return null;
  };
  const rejection = (change, why) => ({ focus: change.focus, change: change.change, why });
  const judged = changes.map((change) => ({ change, why: rejectionOf(change) }));
  const accepted = judged.filter((entry) => entry.why === null).map((entry) => entry.change);
  const rejected = judged
    .filter((entry) => entry.why !== null)
    .map(({ change, why }) => rejection(change, why));
  const focuses = ruleFocusNames.filter((name) => !accepted.some((a) => a.change === "drop" && a.focus === name));
  for (const change of accepted.filter((a) => a.change === "add")) {
    if (focuses.includes(change.focus)) continue;
    if (focuses.length >= lightReview.maxFocuses) {
      rejected.push(rejection(change, `at most ${lightReview.maxFocuses} focuses`));
      continue;
    }
    focuses.push(change.focus);
  }
  return { focuses, rejected };
}

// The focuses a tests fixer answers; every other focus is the code fixer's.
export const TEST_FOCUSES = ["test-quality", "test-level"];

// What a cycle's review sends to each fixer, and what it leaves for the safety net's review of the whole task: a side whose
// findings are all low runs no fixer (in pb's own runs 93% of cycle findings were low, and a fixer often changed nothing),
// and its findings are deferred, never lost. A medium or high finding sends its whole side to its fixer, as before.
export function cycleFixSides(findings) {
  const tests = findings.filter(({ focus }) => TEST_FOCUSES.includes(focus));
  const code = findings.filter(({ focus }) => !TEST_FOCUSES.includes(focus));
  const fixesNow = (side) => side.some(({ severity }) => severity !== "low");
  return { tests: fixesNow(tests) ? tests : [], code: fixesNow(code) ? code : [], deferred: [...(fixesNow(tests) ? [] : tests), ...(fixesNow(code) ? [] : code)] };
}
