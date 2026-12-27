// The scenarios that stand, picked from the artifacts folder's file names, and their rows as the scenarios question and the
// report show them. Pure, no node: imports, so the mod can read them through its own fs as pb gate eval reads them through node's.
import { isVoidedAttempt, returnFileKey } from "./stage-graph.mjs";

// Which of two returns of a stage stands: the later attempt, then within one attempt a kept fix over the producer's return,
// then the later round. A stage's fix loop runs after its producer's last try, so a kept fix is the attempt's result
// whatever round the producer reached: the enumerator asked again in round 2 tied with fix attempt 1 (also round 2), the
// tie went to the enumerator by file name, and the build wrote the pre-fix test cases (live, a Mend, 2026-12-16).
const isFix = ({ role }) => (role === "fix" ? 1 : 0);
export const standingOrder = (a, b) => b.attempt - a.attempt || isFix(b) - isFix(a) || b.round - a.round;

// The returns among the file names that match accepts, the one that stands first (standingOrder), each { pbKey, ...key }.
export function standingKeysAmong(files, match) {
  return files
    .filter((file) => file.endsWith(".json") && !file.startsWith("."))
    .map((file) => ({ pbKey: file.slice(0, -".json".length), ...returnFileKey(file) }))
    .filter(match)
    .sort(standingOrder);
}

// The return that stands among the file names that match accepts (standingOrder), or null.
export const newestKeyAmong = (files, match) => standingKeysAmong(files, match)[0]?.pbKey ?? null;

// The stages whose fix loop rewrites an artifact, each with the producer of its first version.
export const ARTIFACT_PRODUCERS = { intake: "classify-task", "code-scenarios": "enumerate-scenarios-and-test-cases", "code-spike-document": "document-spike", "pr-draft": "draft-pull-request" };

// The current version of a stage attempt's artifact among the file names: its last kept fix, else the producer's return
// (standingOrder). A fix the ledger rolled back never is. Every gate and gate fact judges this version, never one it replaced.
export function currentVersionKey(files, { name, attempt }, ledger) {
  const rolledBack = new Set((ledger?.fixes?.rollbacks ?? []).map((rollback) => rollback?.key));
  const isVersion = ({ pbKey, role, item, stage, attempt: at }) => stage === name && at === attempt && ((role === ARTIFACT_PRODUCERS[name] && item === null) || role === "fix") && !rolledBack.has(pbKey);
  return newestKeyAmong(files, isVersion);
}

// The fixes of this attempt to set aside so the newest version the stage can finish with stands, newest first: walking the
// versions as they stand (standingKeysAmong), each fix problemOf finds a problem in, up to the first version it finds none
// in. None when the newest version can finish, or when no version this attempt's fixes sit on top of can: a fix is set
// aside only for a version before it that would finish.
export function fixesToSetAside(versions, attempt, problemOf) {
  const aside = [];
  for (const version of versions) {
    if (problemOf(version.pbKey) === null) return aside;
    if (version.role !== "fix" || version.attempt !== attempt) return [];
    aside.push(version.pbKey);
  }
  return [];
}

const caseIdsOf = (scenarios) => new Set((Array.isArray(scenarios?.scenarios) ? scenarios.scenarios : []).flatMap((s) => (Array.isArray(s?.test_cases) ? s.test_cases.map((c) => c?.test_case_id) : [])).filter((id) => typeof id === "string"));

// The built test rows whose test case an earlier version of the scenarios listed and the standing one dropped: tests for
// cases the scenarios' fix took out, which a build that read the pre-fix scenarios wrote anyway. A row whose case no version
// listed is left alone. rows come newest first, and a test id's newest row decides. None while no scenarios stand.
export function droppedCaseRowIds(rows, standing, earlier) {
  if (standing === null || standing === undefined) return [];
  const kept = caseIdsOf(standing);
  const dropped = new Set(earlier.flatMap((version) => [...caseIdsOf(version)]).filter((id) => !kept.has(id)));
  const newest = new Map();
  for (const row of rows) if (!newest.has(row?.test_id)) newest.set(row?.test_id, row);
  return [...newest.values()].filter((row) => dropped.has(row?.test_case_id)).map((row) => row.test_id);
}

// A key that can hold the scenarios that stand: an enumerator return or a code-scenarios fix whose attempt is not void.
const isStandingScenarios = (ledger) => ({ role, item, stage, attempt }) =>
  ((role === "enumerate-scenarios-and-test-cases" && item === null) || (role === "fix" && stage === "code-scenarios")) && !isVoidedAttempt(ledger, stage, attempt);

// Every version of the scenarios among the file names, the one that stands first (standingOrder).
export const scenariosVersions = (files, ledger) => standingKeysAmong(files, isStandingScenarios(ledger));

// The scenarios the build stands on, the one reader of them: what the scenarios stage handed on as it finished
// (stages[code-scenarios].handedOn), which G:scenarios passed, while its attempt stands. Before that (the stage still
// running, a scenarios attempt past it, or a ledger from before the record), the version that stands among the file names.
export function scenariosKeyOf(files, ledger) {
  const handed = (Array.isArray(ledger?.stages) ? ledger.stages : []).find(({ name }) => name === "code-scenarios")?.handedOn?.key;
  const key = typeof handed === "string" ? returnFileKey(`${handed}.json`) : null;
  if (key !== null && !isVoidedAttempt(ledger, key.stage, key.attempt)) return handed;
  return newestKeyAmong(files, isStandingScenarios(ledger));
}

// A key that can hold the tests that stand: a placeholders return whose attempt is not void. The newest lists every test of
// the task, the rows of earlier rounds included.
export const isStandingTests = (ledger) => ({ role, stage, attempt }) => role === "create-test-placeholders" && !isVoidedAttempt(ledger, stage, attempt);

const text = (value) => (typeof value === "string" && value.trim() !== "" ? value : undefined);

// A row of a list: its text on one line, so a model's line break cannot break the layout.
const oneLine = (value) => text(value)?.replace(/\s+/g, " ").trim();

// A model wrote the list, so a malformed scenario or test case drops the whole list rather than show part of it.
export function scenarioRows(scenarios) {
  if (!Array.isArray(scenarios) || scenarios.length === 0) return undefined;
  const rows = scenarios.map((s) => ({ description: oneLine(s?.description), tests: Array.isArray(s?.test_cases) ? s.test_cases.map((c) => oneLine(c?.description)) : [undefined] }));
  return rows.every(({ description, tests }) => description !== undefined && !tests.includes(undefined)) ? rows : undefined;
}

// The scenarios with the ids that tie each test case to its tests (a placeholders row names its test_case_id), for the task
// page and the report's TESTS. A malformed scenario or test case drops the whole list, as scenarioRows does.
export function scenarioTree(scenarios) {
  if (!Array.isArray(scenarios) || scenarios.length === 0) return undefined;
  const tree = scenarios.map((s) => ({
    id: text(s?.scenario_id),
    description: oneLine(s?.description),
    cases: Array.isArray(s?.test_cases) ? s.test_cases.map((c) => ({ id: text(c?.test_case_id), description: oneLine(c?.description) })) : [{}],
  }));
  return tree.every(({ id, description, cases }) => id && description && cases.every((c) => c.id && c.description)) ? tree : undefined;
}

// The final checks beside the tests: criteria only a live, paid or manual run can show (a smoke run against a real model, a
// cost cap, a deploy, a human verdict), so no test can pass them. Each keeps its id, its command, why it is not a test, and
// person when it needs a person (pb runs the others), and replaces when it takes the place of an earlier task's check
// (final-check-results.mjs unitFinalChecks retires that one). A malformed list drops the whole list, as scenarioRows does.
export function finalCheckRows(checks) {
  if (!Array.isArray(checks) || checks.length === 0) return undefined;
  const rows = checks.map((c) => ({ ...(oneLine(c?.check_id) ? { id: oneLine(c.check_id) } : {}), description: oneLine(c?.description), ...(oneLine(c?.command) ? { command: oneLine(c.command) } : {}), ...(oneLine(c?.why) ? { why: oneLine(c.why) } : {}), ...(c?.needs_person === true ? { person: true } : {}), ...(oneLine(c?.replaces) ? { replaces: oneLine(c.replaces) } : {}) }));
  return rows.every(({ description }) => description !== undefined) ? rows : undefined;
}

// A bug fix's family as the scenarios question and the report show it: each sibling site with why it shares the bug's
// mechanism, and the reason there is none when the list is empty. Undefined when the return names no family at all (any task
// that is not a bug fix). A malformed member drops the whole list, as scenarioRows does.
export function familyRows(standing) {
  const family = standing?.family;
  const none = oneLine(standing?.family_none_reason);
  if (!Array.isArray(family) && none === undefined) return undefined;
  const members = (Array.isArray(family) ? family : []).map((m) => ({ site: oneLine(m?.site), why: oneLine(m?.why) }));
  if (!members.every(({ site, why }) => site !== undefined && why !== undefined)) return undefined;
  return { members, ...(members.length === 0 && none !== undefined ? { none } : {}) };
}
