// The RED/GREEN cycle's pure rules, read from the ledger and a test row: which GREEN a passing RED was covered by, and
// when a test's records no longer hold. No I/O: pb's CLI gathers what they read.

// The fields of a tests-artifact row that name its test; a record holds only for the row it was made on.
export const SELECTOR_FIELDS = ["runner_id", "test_file", "test_function"];

// The first GREEN this task finished, by where its commit sits in the run's commits, or null before any.
export function earliestGreen({ tests: { perTest = {} }, commits }) {
  const place = ({ sha }) => (commits.includes(sha) ? commits.indexOf(sha) : Infinity);
  const greens = Object.entries(perTest).filter(([, { green }]) => green?.done).map(([test_id, { green: { sha } }]) => ({ test_id, sha }));
  return greens.sort((a, b) => place(a) - place(b))[0] ?? null;
}

// Only a pass at RED after a GREEN of this task can be one that GREEN covered. Before any GREEN, a pass proves nothing.
export const coveredBy = (step, run, ledger) => (step === "red" && run.exitCode === 0 ? earliestGreen(ledger) : null);

// A record holds only for the test it was made on. pb's own build, Task 115d2 (2026-12-07): a test recorded covered by
// existing tests in one attempt had its row moved to a new file holding its placeholder by a later placeholders step; the
// record stood, the build never wrote the test, and the full suite failed on the placeholder at the end. pb tdd state, the
// placeholders checkpoint and pb tdd recheck drop such records, so the test goes back to its RED. A record whose commit is
// not in the branch never reaches an attempt: only committed records carry over to one (shared-node/attempt-start.mjs).
export const CYCLE_STEPS = ["red", "green", "covered"];
const sameSelector = (a, b) => SELECTOR_FIELDS.every((field) => a?.[field] === b[field]);

// Why one row's records no longer hold, with the steps to drop, or null when they hold. placeholderPresent() says whether
// the row's file still names its test function (read only when a record covered by existing tests asks).
export function staleRecord(entry, row, placeholderPresent) {
  const done = CYCLE_STEPS.filter((step) => entry[step]?.done === true);
  if (done.length === 0) return null;
  if (entry.selector !== undefined && !sameSelector(entry.selector, row)) {
    return { why: `its row now names ${row.test_function} in ${row.test_file}, not ${entry.selector.test_function} in ${entry.selector.test_file}, where its records were made`, drop: CYCLE_STEPS };
  }
  const { covered } = entry;
  // A row that is itself an existing test it is covered by (a task with nothing to write) stands while its file holds it.
  const coveredBySelf = Array.isArray(covered?.existing) && covered.existing.some((t) => t?.test_file === row.test_file && t?.test_function === row.test_function);
  if (covered?.done === true && covered.guard === "existing" && !coveredBySelf && placeholderPresent()) {
    return { why: `${row.test_file} now holds ${row.test_function} (its placeholder, or a test of its own), so the existing tests it was covered by no longer stand for it`, drop: CYCLE_STEPS };
  }
  return null;
}
