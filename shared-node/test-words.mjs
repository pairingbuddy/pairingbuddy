// The one wording of how far a task's tests are: the pane's TESTS row, the task page, the report and the end summary read
// it. pb's records call a test that passed at RED before any new code "covered"; a reader took that for code coverage, so
// no surface says it: such a test "needed no new code". Pure; no node: imports.

export const ALREADY_PASSED = "needed no new code";
// Why, in one plain line, for the pages and the report. A test that passes at once counts only once pb proved it can fail
// (shared-node/mutation-proof.mjs), so it passes and fails under a tiny change to its code.
export const ALREADY_PASSED_WHY = "it passed at once, and pb saw it fail under a tiny change to the code it tests, so no new code was needed";

const SEP = " · ";
const detail = (covered) => (covered > 0 ? ` (${covered} ${ALREADY_PASSED})` : "");

// How far the tests are, as one sentence. The headline is what a human means by done: the tests that pass now (built, or
// passed at once), out of the total. Then the ones left (to go while the build runs, not passing once it is over), the cut
// ones, and last, as detail, how many of the passing ones needed no new code. A zero part is left out.
export function countSentence({ total, done, covered, settled, cut = 0 }) {
  const passing = done + covered;
  const left = total - passing;
  const parts = [`${passing === total ? "✓ " : ""}${passing} of ${total} pass`, ...(left > 0 ? [`${left} ${settled ? "not passing" : "to go"}`] : []), ...(cut > 0 ? [`${cut} cut`] : [])];
  return `${parts.join(SEP)}${detail(covered)}`;
}

// The counts with the total not known yet: how many pass so far, with the same detail.
export function foldedSentence({ done = 0, covered = 0 }) {
  return done + covered > 0 ? `${done + covered} pass${detail(covered)}` : "";
}
