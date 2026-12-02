// The corpus is what pb snapshot found, relayed by the runner as the JSON the CLI printed. A snapshot that failed is no
// corpus. Returns { paths, taskType, rolledBack, cutPresent }: the paths to attack, the task type pb snapshot printed beside them
// (for choosing the lens row), and rolledBack, the stage's rollbacks already made as printed (0 unless a non-negative integer).
function snapshotResult(run) {
  const { cli_exit_code: exitCode, cli_output: output } = run.result;
  // The relay may carry text around the JSON (the command line, a note), so it is read as relayedJson reads any relay.
  const printed = relayedJson(output ?? '');
  const usable = exitCode === 0 && printed !== null && printed.ok === true && Array.isArray(printed.paths) && printed.paths.every((p) => typeof p === 'string');
  if (!usable) throw new Error(`pb snapshot gave no corpus (exit ${exitCode}): ${output}`);
  const rolledBack = Number.isInteger(printed.rolledBack) && printed.rolledBack >= 0 ? printed.rolledBack : 0;
  // The tests the human cut whose code is still in their files: a stage that runs the full suite removes them first.
  const cutPresent = Array.isArray(printed.cutPresent) ? printed.cutPresent : [];
  // In a publish run: no full suite ran on HEAD yet, so the draft stage runs it before it finishes.
  const suiteMissing = printed.suiteMissing === true;
  // The full suite this stage ran before its first fix failed: the stage sends the run back rather than fix on it.
  const suiteRed = printed.suiteRed === true;
  return { paths: printed.paths, taskType: printed.taskType, rolledBack, cutPresent, suiteMissing, suiteRed };
}
