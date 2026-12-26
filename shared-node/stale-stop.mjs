// A stop whose cause is gone is not a question for the human (auto: pb keeps going). A stop is stale when the condition it
// records no longer holds at the unit's current HEAD, re-checked from what pb already recorded there:
// - suite: a red full suite (tests-red), or a check runner pb could not start (check-failed), is gone once a green full run
//   is recorded on HEAD's content. pb's full run holds every check (tests, lint, format, type check, build), so a lint,
//   format or type-check red is answered by the same run. check-failed also needs a clean tree: its proof may have left
//   files changed.
// - tree: a commit that failed on a tree that moved under it or held paths it should not (commit-failed) is gone once the
//   tree is clean with no conflict markers and HEAD moved since it failed.
// A stop no check at HEAD can answer (the human's own, a refused push, tests the build could not close, a cap, a config
// that cannot run the tests) is never judged here. A stop recorded at HEAD itself is never stale on a run at that same
// HEAD: pb reran or stopped after that run. With no run recorded at HEAD, the route is to run the suites there
// (RECHECKS.suite.verb), never to ask. Pure, with no node: imports, so the mod can load it.
import { fullRunStanding, suiteAtHead } from "./full-suite.mjs";
import { isResolutionStop } from "./resolution-error.mjs";

export const RECHECKS = {
  suite: { codes: ["tests-red", "check-failed"], verb: "test --full", proves: "a green full run (tests, lint, format, type check) recorded at HEAD" },
  tree: { codes: ["commit-failed"], verb: null, proves: "a clean tree with no conflict markers, HEAD having moved since the stop" },
};

// The stop codes a check at HEAD can answer, each with its kind.
export const RECHECKABLE = Object.fromEntries(Object.entries(RECHECKS).flatMap(([kind, { codes }]) => codes.map((code) => [code, kind])));

const short = (sha) => String(sha ?? "").slice(0, 12);
const shrank = (record) => Array.isArray(record?.shrank) && record.shrank.length > 0;

// held: the run's stop ({ code, ... }); stopHead: the HEAD it was recorded at (its own inputs, else its stage's start), or
// null when not known; head and headTree: the unit's HEAD now; suites: the full runs the unit recorded, oldest first
// (full-suite.mjs unitSuites); clean: the tree holds nothing uncommitted (undefined: not known); marked: files still
// holding conflict markers; ready: the checkout's ready stamp (ready-stamp.mjs, its setupAt), and stoppedAt: when the stop
// was set aside (a parked unit's parkedAt). A red suite on a resolution error (a package or module that did not resolve)
// is stale once the setup ran after it, whatever HEAD: stale installed packages or builds were its cause, not the code.
// Returns null (not re-checkable), { stale: true, code, at, proof }, or { stale: false, code, at, recheck? } where recheck
// names the kind of run HEAD still needs before it can be judged.
export function staleStop({ held, stopHead = null, head, headTree = null, suites = [], clean, marked = [], ready = null, stoppedAt = null }) {
  const kind = RECHECKABLE[held?.code];
  if (kind === undefined || typeof head !== "string" || head === "") return null;
  const code = held.code;
  const setupAt = ready?.setupAt;
  if (kind === "suite" && isResolutionStop(held) && typeof setupAt === "string" && typeof stoppedAt === "string" && setupAt > stoppedAt) {
    return { stale: true, code, at: head, proof: `the setup ran again at ${setupAt}, after the stop on a package or module that did not resolve` };
  }
  const moved = stopHead !== head;
  if (kind === "tree") {
    const stale = moved && clean === true && marked.length === 0;
    return stale ? { stale, code, at: head, proof: `a clean tree with no conflict markers at ${short(head)}` } : { stale: false, code, at: head };
  }
  const record = suiteAtHead(suites, head, headTree);
  if (record === null) return moved ? { stale: false, code, at: head, recheck: "suite" } : { stale: false, code, at: head };
  const green = moved && fullRunStanding(record, head, headTree) === "green" && !shrank(record) && (code !== "check-failed" || clean === true);
  return green ? { stale: true, code, at: head, proof: `a green full run recorded at ${short(record.head ?? head)}` } : { stale: false, code, at: head };
}

// The causes a parked unit is taken up for (auto-route.mjs offeredFor): each once per HEAD.
export const staleCause = (judged) => `stale:${judged.code}:${judged.at}`;
export const recheckCause = (judged) => `recheck:${judged.code}:${judged.at}`;

// What pb records when it clears a stale stop: what, at which sha, which run proved it, when, and that pb did it.
export const staleClearing = (judged, clearedAt) => ({ code: judged.code, at: judged.at, proof: judged.proof, clearedAt, by: "pb" });

// The words for a stale stop pb cleared or names the command for.
export const staleWords = (judged) => `the stop "${judged.code}" no longer holds at ${short(judged.at)}: ${judged.proof}`;
