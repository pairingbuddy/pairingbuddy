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
// A check a later task's check replaces (its replaces: the earlier check's id in the unit, or its own id when only one
// earlier check has it) is retired: kept in the list with retired: { by }, and never run (liveFinalChecks). Live: a rework
// added a check on its own ports to replace an earlier task's check of the same stack, both ran, and the old one failed on
// the port clash.
export function unitFinalChecks(unit) {
  const checks = (Array.isArray(unit?.tasks) ? unit.tasks : []).flatMap(({ title, finalChecks: own }, i) => (Array.isArray(own) ? own : []).map((check, j) => ({ ...check, id: `${i + 1}.${check.id ?? j + 1}`, task: title, place: i })));
  const retiredBy = new Map();
  for (const check of checks) {
    const named = typeof check.replaces === "string" ? check.replaces.trim() : "";
    if (named === "") continue;
    const earlier = checks.filter(({ place }) => place < check.place);
    const exact = earlier.filter(({ id }) => id === named);
    const bare = earlier.filter(({ id }) => id.slice(id.indexOf(".") + 1) === named);
    const target = exact.length === 1 ? exact[0] : bare.length === 1 ? bare[0] : null;
    if (target !== null && !retiredBy.has(target.id)) retiredBy.set(target.id, check.id);
  }
  return checks.map(({ place: _place, ...check }) => (retiredBy.has(check.id) ? { ...check, retired: { by: retiredBy.get(check.id) } } : check));
}

// The checks no later check retired: the ones pb runs.
export const liveFinalChecks = (checks) => checks.filter(({ retired }) => retired === undefined);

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
