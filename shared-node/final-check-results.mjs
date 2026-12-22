// Final check results, one store: the run's ledger (finalChecks), newest last. pb final-check records a check the session
// ran during its task; pb final-check run, in the publish run, each check the human asked pb to run before the pull request,
// with its question's number. Each is { id, result (pass, fail or not run), note, at }, and pb's own keep their question,
// description and command. Every reader reads them here. Pure, no imports.

const recorded = (ledger) => (Array.isArray(ledger?.finalChecks) ? ledger.finalChecks : []);

// The newest result of each check.
export const finalCheckResults = (ledger) => [...new Map(recorded(ledger).map((check) => [check.id, check])).values()];

// The checks whose newest result failed.
export const failedFinalChecks = (ledger) => finalCheckResults(ledger).filter(({ result }) => result === "fail");

// The ledger with these results recorded after the others.
export const withFinalChecks = (ledger, checks) => ({ ...ledger, finalChecks: [...recorded(ledger), ...checks] });

// Whether pb already ran the checks of the unit's question n.
export const ranQuestion = (ledger, n) => recorded(ledger).some(({ question }) => question === n);

// The results told in a few lines, for the pull request's draft; "" with none.
export function finalCheckText(ledger) {
  const results = finalCheckResults(ledger);
  return results.length === 0 ? "" : ["Final checks run:", ...results.map(({ id, description, result, note }) => `- ${description ?? id}: ${result} (${note})`)].join("\n");
}
