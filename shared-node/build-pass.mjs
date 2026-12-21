// The build's rules for a pass that starts on tests an earlier pass finished (a build sent back to mend a red suite): carry
// the finished test list over instead of asking for placeholders again, put back any finished test a step stubbed, send a
// reopened stub to its RED, and settle the doubts of tries a later step made moot. Pure: the CLI and the stage feed them.
import { parseKey } from "./keys.mjs";
import { testBlockOf } from "./test-names.mjs";
import { isClosedCycle } from "./cycle-route.mjs";

export { isClosedCycle };

// The ids of the test list an earlier pass had accepted (the human's cuts left out), which a new pass carries over as it
// is: its built tests stand on their records, proven by the recheck, and only the rest are built. null when none is left.
export function carriedTests({ rows, cut = [] }) {
  const kept = rows.filter(({ test_id: id }) => !cut.includes(id)).map(({ test_id: id }) => id);
  return kept.length === 0 ? null : kept;
}

// Each finished test whose own lines a step changed, put back as they were before the step: its block replaced in the
// file, or the whole file back when the block or the file is gone. before and now read a file's text, or null.
// Returns { files: { path: text }, restored: [ids] }.
export function closedTestsPutBack({ closed, before, now }) {
  const files = {};
  const restored = [];
  for (const { test_id: id, test_file: file, test_function: name } of closed) {
    const old = before(file);
    const oldBlock = old === null ? null : testBlockOf(old, name);
    if (oldBlock === null) continue;
    const current = Object.hasOwn(files, file) ? files[file] : now(file);
    const currentBlock = current === null ? null : testBlockOf(current, name);
    if (currentBlock === oldBlock) continue;
    files[file] = currentBlock === null ? old : current.replace(currentBlock, () => oldBlock);
    restored.push(id);
  }
  return { files, restored };
}

// A failing finished test opens again for its GREEN, unless it is a stub: GREEN cannot write a test, so it goes back to
// its RED.
export function recheckRoutes({ failing, isStub }) {
  return { reopen: failing.filter((id) => !isStub(id)), rebuild: failing.filter((id) => isStub(id)) };
}

const CYCLE_ROLES = ["implement-tests", "implement-code"];

const keyOrNull = (key) => {
  try {
    return parseKey(key);
  } catch {
    return null;
  }
};

// A RED or GREEN try's doubt is moot once its test is finished by another step of that test, kept in the try's attempt
// or later: the try was refused, and the kept step answered it. A doubt the kept step itself said stands, and so does
// one no later kept step of its test answered.
export function cycleDoubtSettled(pbKey, ledger) {
  const { role, item, attempt } = parseKey(pbKey);
  if (!CYCLE_ROLES.includes(role) || item === null) return false;
  if (!isClosedCycle(ledger.tests?.perTest?.[item])) return false;
  const kept = (ledger.checkpoints ?? []).map(({ key }) => key).filter((key) => typeof key === "string");
  if (kept.includes(pbKey)) return false;
  return kept.some((key) => {
    const other = keyOrNull(key);
    return other !== null && CYCLE_ROLES.includes(other.role) && other.item === item && other.attempt >= attempt;
  });
}
