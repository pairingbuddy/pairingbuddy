// A pb verb that failed unexpectedly: a pb bug, not the run's. pb keeps it in the open run (run/task/crash.json) and the
// views read it as a stop, so they show red with what pb said instead of "working" while nothing can move. Pure, no
// node: imports, so the mod can import it.
import { PB_CRASH } from "./stop-codes.mjs";

export const CRASH_FILE = "crash.json";

const WHAT_MAX = 300;
const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const bounded = (text) => (text.length <= WHAT_MAX ? text : `${text.slice(0, WHAT_MAX - 1).trimEnd()}…`);

// The ledger as the views read it: a crash, while no other stop stands, is the run's stop. It is never written back, so
// nothing has to be cleared before the verb runs again. Its seq is when it happened, so the alert sounds once per crash.
export function withCrash(ledger, crash) {
  if (!ledger || ledger.stop || typeof crash?.verb !== "string") return ledger;
  const said = bounded(oneLine(crash.message));
  const stop = {
    code: PB_CRASH,
    seq: Number.isFinite(Date.parse(crash.at)) ? Date.parse(crash.at) : 1,
    reason: said,
    why: `pb ${crash.verb} crashed`,
    detail: `pb ${crash.verb} failed with a bug in pb itself: ${said}`,
    options: ["Report what pb said to whoever maintains pb. Nothing in your work caused it, and nothing was lost.", "When pb is updated, say go on: the session runs the same step again."],
  };
  return { ...ledger, needsHuman: null, stop, crashed: crash.verb };
}

// What the session is told while a crash stands. pbLine is pb as the session calls it, with the verb.
export const crashAction = (stop, pbLine) => `${stop.detail} Do not run it again and do not edit pb or its records. Tell the human this in plain words, with these options: ${stop.options.map((option, i) => `${i + 1}. ${option}`).join(" ")} Go no further. Only if they say pb was updated, run ${pbLine}.`;
