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
// failing: the ids of the failing tests a send-back handed the task (failingIdsInTask), each of which a case must name.
export function scenariosProblem(result, taskType, failing = []) {
  if (scenarioCaseCount(result?.scenarios) === 0) return 'the scenarios step returned no test cases, so the tests step would have nothing to write tests from';
  return finalCheckCasesProblem(result) ?? failingCoverageProblem(result, failing) ?? (taskType === 'bug_fix' ? familyProblem(result) : null);
}

// ---------- the failing tests a send-back hands on ----------
// A send-back a failing full suite caused (a Mend's red suite sent to intake as a bug fix, a red-suite Mend task) names the
// failing tests by exact id in the task, so the scenarios cover each one and the build runs them first (live, T12c1 Mend 1,
// 2026-12-17: the scenarios planned only "ARCHITECTURE.md has no markers", which already passed, and never the failing test).
// An id is file::name: pytest's own id, and for a test a wrapping runner ran (pytest running node --test) the inner file
// and the test's name.

export const FAILING_HANDED_MAX = 20;
const FAILING_HEAD = 'Failing tests (pb\'s own: the full suite fails on each, so a test case names each as its existing_test, and the build makes it pass):';
const FAILURE_MARK = /^(?:FAIL|FAILED|ERROR|×|✗|✖|●|not ok \d+ -|--- FAIL:|\(fail\))\s+/;
const NESTED_FILE = /^(?:FAIL|FAILED)\s+(\S+):$/;
const bareFailure = (line) => String(line ?? '').trim().replace(FAILURE_MARK, '').trim();

// A wrapping runner's inner failures: a file's heading line ("FAILED tests/js/x.test.mjs:") names the file of the tests
// listed under it.
function nestedIds(lines) {
  const ids = [];
  let file = null;
  for (const line of lines) {
    const heading = NESTED_FILE.exec(String(line ?? '').trim());
    if (heading !== null) {
      file = heading[1];
      continue;
    }
    const bare = bareFailure(line);
    if (bare !== '') ids.push(bare.includes('::') || file === null ? bare : `${file}::${bare}`);
  }
  return ids;
}

// pytest's heading for a failure ("TestC.test_x") as its id ends ("...::TestC::test_x").
const endsAs = (id, name) => id.split('::').slice(1).join('.') === name;

// The exact ids of the tests the failing runs name, the inner ones behind a wrapper too; the wrapper itself (a test whose
// output held them, run.wrappers) is left out, as its inner tests stand for it. Bounded at FAILING_HANDED_MAX.
export function failingTestIds(runs) {
  const ids = [];
  for (const run of Array.isArray(runs) ? runs : []) {
    const wrappers = Array.isArray(run?.wrappers) ? run.wrappers : [];
    const outer = (run?.failures ?? []).map(bareFailure).filter((id) => id !== '' && !wrappers.some((name) => endsAs(id, name)));
    for (const id of [...outer, ...nestedIds(run?.nested ?? [])]) if (!ids.includes(id)) ids.push(id);
  }
  return eachOnce(ids).slice(0, FAILING_HANDED_MAX);
}

// Each real failing test once: a bare name gives way to its file::name, and a parent (a pytest class) to the test under it.
const eachOnce = (ids) => ids.filter((id) => !ids.some((other) => other !== id && ((!id.includes('::') && other.endsWith(`::${id}`)) || other.startsWith(`${id}::`))));

// The lines a task carries them in; empty for none. A backtick in an id is written as a quote, so the list reads back.
export function failingBlock(ids) {
  if (!Array.isArray(ids) || ids.length === 0) return '';
  return [FAILING_HEAD, ...ids.map((id) => `- \`${String(id).replace(/`/g, "'")}\``)].join('\n');
}

// Where a task carries its failing test ids (failingBlock), at any indent: the heading's line and the line after the
// last id, or null when it carries none.
function failingSpan(lines) {
  const at = lines.findIndex((line) => line.trim() === FAILING_HEAD);
  if (at === -1) return null;
  let end = at + 1;
  while (end < lines.length && /^\s*- `.*`\s*$/.test(lines[end])) end += 1;
  return { at, end };
}

// The failing test ids a task carries; [] when it carries none. The list is worked out each time it is read, so a task
// sent back under an older rule resumes under this one: each real failing test once, and none that isTest (file::name),
// pb's own existing_test check where it can read the repo, would refuse.
export function failingIdsInTask(text, isTest = () => true) {
  const lines = String(text ?? '').split('\n');
  const span = failingSpan(lines);
  if (span === null) return [];
  const ids = lines.slice(span.at + 1, span.end).map((line) => /^\s*- `(.*)`\s*$/.exec(line)[1]);
  return eachOnce(ids).filter((id) => !id.includes('::') || isTest(id));
}

// The task without its failing tests: pb hands them apart, worked out when read, so an agent reads one list.
export function withoutFailing(text) {
  const lines = String(text ?? '').split('\n');
  const span = failingSpan(lines);
  return span === null ? String(text ?? '') : [...lines.slice(0, span.at), ...lines.slice(span.end)].join('\n').trimEnd();
}

// Whether a handed id names this test ({ test_file, test_function }): by its name, and by its file too when the id has one
// (file::name). A nested runner's failure can come out as a bare name, with no file (live, 2026-12-18).
export function namesHanded(id, test) {
  const at = String(id).indexOf('::');
  return typeof test?.test_function === 'string' && (at === -1 ? id === test.test_function : id.slice(0, at) === test.test_file && id.slice(at + 2) === test.test_function);
}

// Why the scenarios leave a handed failing test uncovered, or null: each must be a test case's existing_test, so its RED is
// that test failing and its GREEN makes it pass. A new test, or a case that only names it in words, may already pass at
// RED and proves nothing about the failure.
export function failingCoverageProblem(result, failing) {
  if (!Array.isArray(failing) || failing.length === 0) return null;
  const named = (Array.isArray(result?.scenarios) ? result.scenarios : []).flatMap((scenario) => (Array.isArray(scenario?.test_cases) ? scenario.test_cases.map((testCase) => testCase?.existing_test) : []));
  const missing = failing.filter((id) => !named.some((test) => namesHanded(id, test)));
  if (missing.length === 0) return null;
  return `the full suite fails on tests the scenarios do not cover: ${missing.join('; ')}. Give each a test case whose existing_test names it (test_file is the part before the first ::, test_function the rest; a bare name is the test_function, in the file that declares it), so its RED is that test failing and its GREEN makes it pass. A new test, or a case that already passes at RED, is no cover for a failing test`;
}

// The failing test ids that are none of the task's own tests (rows: the build's test list, a row's whole file too): a
// break the task made outside itself, which the full suite after its first GREEN hands to the next GREEN.
export const outsideFailures = (ids, rows) => ids.filter((id) => !rows.some((row) => id === row.test_file || namesHanded(id, row)));

// Whether a build row is a handed failing test: an older test (existing) the task did not write, named by its id (namesHanded).
export const isHandedRow = (row, failing) => row?.existing === true && Array.isArray(failing) && failing.some((id) => namesHanded(id, row));

// The build's test ids with the handed failing tests first, in their own order otherwise: they are the build's first work.
export function handedFirst(rows, failing) {
  const list = Array.isArray(rows) ? rows : [];
  return [...list.filter((row) => isHandedRow(row, failing)), ...list.filter((row) => !isHandedRow(row, failing))].map((row) => row.test_id);
}

// Why the build must not write tests from the scenarios that stand now, or null: the scenarios stage recorded at its finish
// which return it handed on and that return's hash, and G:scenarios passed on that. Another return standing now, or the
// same one changed, is not what the gate passed. A ledger from before the record (record undefined) says nothing.
export function handedOnProblem(record, key, sha256) {
  if (record === null || record === undefined) return null;
  if (record.key !== key) return `the scenarios the build would write tests from (${key}) are not the ones G:scenarios passed (${record.key}), so pb writes no test from them`;
  if (record.sha256 !== sha256) return `the scenarios at ${key} changed after G:scenarios passed them, so pb writes no test from them`;
  return null;
}

// ---------- final checks are pb's, never test cases ----------
// pb runs the full suite and the lint and format checks itself at every task's end, and a live smoke run is a final check
// the human runs. A test case that only says one of them passes is no test: its test would run the project's own suite
// from inside that suite (live, a base-merge Mend, 2026-12-16). The claim must be the case's subject, at its start, so a
// test of the code those runs use ("pb publish refuses when the full suite fails") stays a test case.
const FINAL_CHECK_LEAD = /^(?:(?:verify|check|ensure|assert|confirm)(?: that)? )?(?:the )?/;
const FINAL_CHECK_TAIL = '(?: (?:at|on|after|with|for|in|again|still|locally|live|within|when|once)\\b.*)?$';
const FINAL_CHECK_VERB = '(?:still )?(?:pass|passes|passing|is green|are green|stays green|stay green|runs green|run green|green|is clean|are clean|stays clean|clean|succeeds?)';
const FINAL_CHECK_PATTERNS = [
  ['suite', new RegExp(`^(?:(?:full|whole|entire|complete) (?:test )?suite|test suite|all (?:the )?tests|every test)(?:(?: (?:and|plus|with))? (?:the )?(?:lint|linting|linter|format|formatting|ruff|checks?))* ${FINAL_CHECK_VERB}${FINAL_CHECK_TAIL}`)],
  ['lint', new RegExp(`^(?:\\w+ )?(?:lint|linting|linter|format|formatting|ruff|eslint|prettier|flake8|black|mypy|type ?check(?:ing)?)(?: (?:and|plus) (?:the )?(?:lint|linting|format|formatting|type ?checks?))?(?: (?:check|checks))? ${FINAL_CHECK_VERB}${FINAL_CHECK_TAIL}`)],
  ['smoke', new RegExp(`^(?:(?:live|real) )?(?:smoke(?: (?:run|runs|test|tests|check|checks))?(?: s\\d+(?: (?:to|through) s\\d+)?)?|s\\d+(?: (?:to|through) s\\d+)?(?: smoke)?(?: (?:run|runs))?) ${FINAL_CHECK_VERB}${FINAL_CHECK_TAIL}`)],
];

const finalCheckText = (text) => (typeof text === 'string' ? text.toLowerCase().replace(/[-_,;]+/g, ' ').replace(/\s+/g, ' ').trim().replace(FINAL_CHECK_LEAD, '') : '');

// Which final check a test case (or a test row) only claims passes: 'suite', 'lint' or 'smoke', or null for a real test case.
// Its id and its description are read alike.
export function finalCheckKind(testCase) {
  const texts = [testCase?.test_case_id, testCase?.description, testCase?.test_case_description, testCase?.test_id].map(finalCheckText).filter((text) => text !== '');
  for (const [kind, pattern] of FINAL_CHECK_PATTERNS) if (texts.some((text) => pattern.test(text))) return kind;
  return null;
}

// Why a scenarios return lists a final check as a test case, as feedback for the next try, or null when it lists none.
export function finalCheckCasesProblem(result) {
  const cases = (Array.isArray(result?.scenarios) ? result.scenarios : []).flatMap((scenario) => (Array.isArray(scenario?.test_cases) ? scenario.test_cases : []));
  const named = (kinds) => cases.filter((testCase) => kinds.includes(finalCheckKind(testCase))).map((testCase) => String(testCase?.test_case_id ?? testCase?.description));
  const ours = named(['suite', 'lint']);
  const smoke = named(['smoke']);
  if (ours.length === 0 && smoke.length === 0) return null;
  const parts = [
    ...(ours.length === 0 ? [] : [`${ours.join(', ')} ${ours.length === 1 ? 'is a final check' : 'are final checks'} pb runs itself: the full suite and the lint and format checks run at every task's end, so drop ${ours.length === 1 ? 'it' : 'them'} from the scenarios and from final_checks`]),
    ...(smoke.length === 0 ? [] : [`${smoke.join(', ')} ${smoke.length === 1 ? 'is a live run' : 'are live runs'}, which no test can pass: move ${smoke.length === 1 ? 'it' : 'them'} to final_checks`]),
  ];
  return `the scenarios list final checks as test cases. ${parts.join('; ')}. A test of the code those runs use is still a test case`;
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

// ---------- what a kept fix must still hand on ----------
// A review's fix rewrites a stage's return, and the return it writes stands in place of the one before. The fix loop keeps
// no fix that the stage's finish, or the step that ends the stage, would refuse: it rolls the fix back, so the version
// before it stands, and gives the next try these words (live, T12a, 2026-12-17: a scenarios fix dropped a bug fix's family,
// the finish stopped on it, and the stage's whole attempt was lost). One check per stage whose fix loop runs in artifact
// mode; a commit-mode fix is judged by pb checkpoint, which runs the full suite the finish asks for.
const missingTextProblem = (result, field, what) => (isBlank(result?.[field]) ? `the fix's return has no ${field}, and ${what}` : null);

// Why pb spike write, which ends the spike's write-up stage, cannot write this return, or null when it can.
export function spikeDocumentProblem(result) {
  return typeof result?.document === 'string' && result.document.length > 0 ? null : 'the document-spike return has no document: its document must be a non-empty string, the write-up pb writes to the spike\'s doc_path';
}

export const FIX_KEEP_CHECKS = {
  intake: (result) => missingTextProblem(result, 'task_type', 'the run is typed from it'),
  'code-scenarios': (result, taskType, failing) => scenariosProblem(result, taskType, failing),
  'code-spike-document': (result) => spikeDocumentProblem(result),
  'pr-draft': (result) => missingTextProblem(result, 'title', 'the pull request is opened with it') ?? missingTextProblem(result, 'body', 'the pull request\'s description is its body'),
};

// Why the stage could not finish with this fix's return standing, as feedback for the next try, or null when it could (or
// the stage has no keep check). taskType is the run's: only a bug fix must name its family. failing: the failing test ids
// the task was handed, which the scenarios must still cover.
export function fixKeepProblem(stage, result, taskType, failing = []) {
  if (!Object.hasOwn(FIX_KEEP_CHECKS, stage)) return null;
  if (result === null || typeof result !== 'object') return 'the fix returned nothing pb can read';
  return FIX_KEEP_CHECKS[stage](result, taskType, failing);
}
