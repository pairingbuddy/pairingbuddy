// Limits shared by the workflow stages and the progress view.
// No imports, no Node APIs. The export sits alone at the start of a line so a bundler can inline this file by stripping `export `.

// How often one step is tried before the stage stops: a re-run starts these over, and a human stands between re-runs.
export const MAX_TRIES = 3;

// A cap stops loops, not work: the one rule for every retry cap pb counts (step tries, stage tries, send-backs, fix undos).
// A try counts toward its cap only when it made no progress, so pb stops after a cap's size of tries in a row that made
// none. A try makes progress when it leaves strictly fewer failing (tests, checks, findings or gaps) than the best try
// before it; against the best, so a count that swings up and down still runs out. A try with no count made none. The
// futile-rerun rule stays first: identical inputs are never run again (shared-node/futile-rerun.mjs).
// state: { stalled, best } after the tries before (undefined before the first); failing: what this try left, or null.
export function stallAfter(state, failing) {
  const best = Number.isInteger(state?.best) ? state.best : null;
  const known = Number.isInteger(failing) && failing >= 0;
  const progressed = known && best !== null && failing < best;
  return { stalled: progressed ? 0 : (state?.stalled ?? 0) + 1, best: known && (best === null || failing < best) ? failing : best, progressed };
}
export const stalledTries = (counts) => counts.reduce(stallAfter, undefined)?.stalled ?? 0;

// How many fix attempts the lenses allow before the stage stops; keep equal to maxAttempts in contracts/lenses.json.
export const MAX_FIX_UNDOS = 5;
