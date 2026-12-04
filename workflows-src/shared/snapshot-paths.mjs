// The corpus is what pb snapshot found, relayed by the runner as the JSON the CLI printed: the last document that names
// paths, since the step may run another pb command first (the safety net's full suite). A snapshot that failed, or a
// relay with no such document, is no corpus: null. Returns { paths, taskType, rolledBack, cutPresent }: the paths to attack, the task type pb snapshot printed beside them
// (for choosing the lens row), and rolledBack, the stage's rollbacks already made as printed (0 unless a non-negative integer).
function snapshotResult(relay) {
  const { cli_exit_code: exitCode, cli_output: output } = relay ?? {};
  const isCorpus = (doc) => doc?.ok === true && Array.isArray(doc.paths) && doc.paths.every((p) => typeof p === 'string');
  const printed = exitCode === 0 ? relayedJsons(output).filter(isCorpus).at(-1) : undefined;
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
  return { paths: printed.paths, taskType: printed.taskType, rolledBack, cutPresent, suiteMissing, suiteRed, suiteRun };
}

// Runs a stage's snapshot step and reads its corpus, or stops the stage. A relay with no corpus in it runs the same step
// once more (the runner may have mangled pb's words); a refusal pb printed, or a second relay with no corpus, records a
// step-failed stop, and a relay never read a relay-unread one, so the stage never ends with its workflow dead and the run still marked active.
// Returns { run, ...snapshotResult } to go on with, or { stopped } for the stage to return.
async function snapshotOrStop(stage, commands, { round = 1, item = null } = {}) {
  const first = await runCommands(stage, commands, { round, item });
  const read = snapshotResult(first.result);
  if (read !== null) return { run: first, ...read };
  const refused = first.result?.cli_exit_code !== 0 && /^pb: /m.test(first.result?.cli_output ?? '');
  const again = refused ? first : await runCommands(stage, commands, { round, item: item === null ? 'snapshot-unread' : `${item}-unread` });
  const reread = refused ? null : snapshotResult(again.result);
  if (reread !== null) return { run: again, ...reread };
  const reason = unusableReplyStop(again.result);
  const runner = await runCommands(stage, [`stage stop ${reason}`], { round, item: item === null ? 'snapshot-unread-stop' : `${item}-unread-stop` });
  return { stopped: { started: true, stopReason: reason, snapshot: again, runner } };
}
