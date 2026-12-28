// The corpus is what pb snapshot found: the last document of the call that names paths, since the step may run another
// pb command first. A snapshot that failed, or a call with no such document, is no corpus: null. Returns { paths, taskType, rolledBack, cutPresent, pieces, mergeReview, followUpScope }: the paths to attack, the task type pb snapshot printed beside them
// (for choosing the lens row), and rolledBack, the stage's rollbacks already made as printed (0 unless a non-negative integer).
function snapshotResult(relay) {
  const isCorpus = (doc) => doc?.ok === true && Array.isArray(doc.paths) && doc.paths.every((p) => typeof p === 'string');
  const printed = okDocs(relay).filter(isCorpus).at(-1);
  if (printed === undefined) return null;
  const rolledBack = Number.isInteger(printed.rolledBack) && printed.rolledBack >= 0 ? printed.rolledBack : 0;
  // The tests the human cut whose code is still in their files: a stage that runs the full suite removes them first.
  const cutPresent = Array.isArray(printed.cutPresent) ? printed.cutPresent : [];
  // In a publish run: no full suite ran on HEAD yet, so the draft stage runs it before it finishes.
  const suiteMissing = printed.suiteMissing === true;
  // The full suite this stage ran before its first fix failed: the stage sends the run back rather than fix on it.
  const suiteRed = printed.suiteRed === true;
  // Whether a full suite of this stage attempt is on record; null when pb did not say (outside a run).
  const suiteRun = typeof printed.suiteRun === 'boolean' ? printed.suiteRun : null;
  // The subject's pieces, each a reviewer reads whole; none when pb did not list them.
  const pieces = Array.isArray(printed.pieces) && printed.pieces.every((p) => typeof p === 'string') ? printed.pieces : [];
  // A merge review's versions of each file resolved by hand, which pb wrote for reviewers that run no git; null otherwise.
  const mergeReview = typeof printed.mergeReview === 'string' && printed.mergeReview !== '' ? printed.mergeReview : null;
  // A follow-up's scope: the files its carried findings name, where its fixer works; null for any other unit.
  const followUpScope = Array.isArray(printed.followUpScope) && printed.followUpScope.every((p) => typeof p === 'string') ? printed.followUpScope : null;
  // The work pb accepted into the task, for the fixer first: the key its fix answers to and the items; null with none.
  const accepted = typeof printed.accepted?.key === 'string' && Array.isArray(printed.accepted.findings) && printed.accepted.findings.length > 0 ? printed.accepted : null;
  return { paths: printed.paths, taskType: printed.taskType, rolledBack, cutPresent, suiteMissing, suiteRed, suiteRun, pieces, mergeReview, followUpScope, accepted };
}

// Runs a stage's snapshot step and reads its corpus, or stops the stage as step-failed (pb refused it, or never answered
// after runCommands ran it again), so the stage never ends with its workflow
// dead and the run still marked active. Returns { run, ...snapshotResult } to go on with, or { stopped } for the stage to return.
async function snapshotOrStop(stage, commands, { round = 1, item = null, ranByHook = null } = {}) {
  const run = await runCommands(stage, commands, { round, item, ranByHook });
  const read = snapshotResult(run.whole);
  if (read !== null) return { run, ...read };
  const reason = STEP_STOPS.stepFailed;
  const runner = await runCommands(stage, [`stage stop ${reason}`], { round, item: item === null ? 'snapshot-unread-stop' : `${item}-unread-stop` });
  return { stopped: { started: true, stopReason: reason, snapshot: run, runner } };
}
