// The one stall rule, shared by the CLI, the workflow stages, the hooks and the views.
// No imports, no Node APIs. The export sits alone at the start of a line so a bundler can inline this file by stripping `export `.

// pb stops only when tries make no progress: STALL_AFTER tries in a row that made none. This is the one cap pb counts (a
// step's tries, a stage's runs, send-backs, mends, fix undos, publish tries, conflict tasks, the loop guard); the only
// other rule is futile-rerun: identical inputs are never run again (shared-node/futile-rerun.mjs).
export const STALL_AFTER = 3;

// A try makes progress when it leaves strictly fewer failing (tests, checks, findings or gaps) than the best try before it;
// against the best, so a count that swings up and down still runs out. A try with no count made none.
// A retry must bring something new: a try that repeats the one before it (repeat: the same refusal while nothing that
// feeds the step changed, or a blocker named again) stalls the tries at once, unless it made progress.
// state: { stalled, best } after the tries before (undefined before the first); failing: what this try left, or null.
export function stallAfter(state, failing, repeat = false) {
  const best = Number.isInteger(state?.best) ? state.best : null;
  const known = Number.isInteger(failing) && failing >= 0;
  const progressed = known && best !== null && failing < best;
  const stalled = progressed ? 0 : repeat ? Math.max(STALL_AFTER, (state?.stalled ?? 0) + 1) : (state?.stalled ?? 0) + 1;
  return { stalled, best: known && (best === null || failing < best) ? failing : best, progressed, ...(repeat && !progressed ? { repeated: true } : {}) };
}
export const stalledTries = (counts) => (Array.isArray(counts) ? counts : []).reduce((state, failing) => stallAfter(state, failing), undefined)?.stalled ?? 0;
// Whether tries have stalled, so pb tries no more: a series (what each try left failing, null when not known), or a number
// of tries that carry no count, none of which made progress.
export const stalled = (tries) => (Number.isInteger(tries) ? tries : stalledTries(tries)) >= STALL_AFTER;
// The series with one more try that left failing (null: not known).
export const withTry = (counts, failing = null) => [...(Array.isArray(counts) ? counts : []), Number.isInteger(failing) ? failing : null];
