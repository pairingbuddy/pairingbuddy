// The one wording of how far a task's tests are: the pane's TESTS row, the task page and the report read it. pb's records
// call a test that passed at RED before any new code "covered"; a reader took that for code coverage, so no surface says it:
// such a test "already passed". Pure; no node: imports.

export const ALREADY_PASSED = "already passed";
// Why, in one plain line, for the pages and the report. A test that passes at once counts only once pb proved it can fail
// (shared-node/mutation-proof.mjs), so "already passed" means it passes and fails without its code.
export const ALREADY_PASSED_WHY = "it passed at once, and pb saw it fail with the code it tests taken away, so no new code was needed";

const SEP = " · ";

// How far the tests are, as one sentence. While the build runs its parts add up to the total: done, already passed, to go.
// Once the build is over: how many pass of the total, the already passed among them, and how many do not pass. A zero part
// is left out; the first part always stays.
export function countSentence({ total, done, covered, settled }) {
  if (!settled) {
    const left = total - done - covered;
    return [`${done} of ${total} done`, ...(covered > 0 ? [`${covered} ${ALREADY_PASSED}`] : []), ...(left > 0 ? [`${left} to go`] : [])].join(SEP);
  }
  const passing = done + covered;
  const head = `${passing === total ? "✓ " : ""}${passing} of ${total} pass`;
  const among = covered > 0 ? ` (${covered} ${ALREADY_PASSED})` : "";
  const failing = total - passing;
  return `${head}${among}${failing > 0 ? `${SEP}${failing} not passing` : ""}`;
}

// The counts with the total not known yet: done and already passed, each only when there is one.
export function foldedSentence({ done = 0, covered = 0 }) {
  return [...(done > 0 ? [`${done} done`] : []), ...(covered > 0 ? [`${covered} ${ALREADY_PASSED}`] : [])].join(SEP);
}
