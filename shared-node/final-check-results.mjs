// Final check results, one store: the run's ledger (finalChecks), newest last. pb final-check records a check the session
// ran during its task; pb final-check run, in the publish run, each check the unit's tasks named, before the draft: run when
// it has a command, not run when it needs a person or pb could not run it. Each is { id, result (pass, fail or not run),
// note, at }, and pb's own keep their task, description, command, why and person. Every reader reads them here. Pure, no
// imports.

const recorded = (ledger) => (Array.isArray(ledger?.finalChecks) ? ledger.finalChecks : []);

// The newest result of each check.
export const finalCheckResults = (ledger) => [...new Map(recorded(ledger).map((check) => [check.id, check])).values()];

// The checks whose newest result failed.
export const failedFinalChecks = (ledger) => finalCheckResults(ledger).filter(({ result }) => result === "fail");

// The ledger with these results recorded after the others.
export const withFinalChecks = (ledger, checks) => ({ ...ledger, finalChecks: [...recorded(ledger), ...checks] });

// Every final check the unit's task records name, each with its task and an id unique in the unit (the task's place first).
export const unitFinalChecks = (unit) =>
  (Array.isArray(unit?.tasks) ? unit.tasks : []).flatMap(({ title, finalChecks: checks }, i) => (Array.isArray(checks) ? checks : []).map((check, j) => ({ ...check, id: `${i + 1}.${check.id ?? j + 1}`, task: title })));

// The checks with no result in the ledger yet.
export const pendingFinalChecks = (checks, ledger) => checks.filter(({ id }) => !recorded(ledger).some((check) => check.id === id));

// The results for the pull request's draft: the checks pb ran, then the ones a person runs, which the body's How to test
// locally section gives step by step; "" with none.
export function finalCheckText(ledger) {
  const results = finalCheckResults(ledger);
  const ran = results.filter(({ result }) => result !== "not run");
  const local = results.filter(({ result }) => result === "not run");
  const name = ({ id, description }) => `- ${description ?? id}`;
  return [
    ...(ran.length === 0 ? [] : ["Final checks pb ran:", ...ran.map((check) => `${name(check)}: ${check.result} (${check.note})`)]),
    ...(local.length === 0 ? [] : ["How to test locally (pb did not run these: give each step and command in the body's How to test locally section):", ...local.map((check) => `${name(check)}${check.command ? `: \`${check.command}\`` : ""} (${check.note})`)]),
  ].join("\n");
}
