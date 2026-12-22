// Finish before starting: the cap on unfinished units. A unit is unfinished while it is open or parked and not yet published
// or ended; a unit only queued for its first [HUMAN] task, never opened, is not. At the cap no new unit opens: the build
// takes up an unfinished one pb can move, else waits on the human (live, 2026-12-16: with units parked for the human the plan
// went on, so ten units stood started and unfinished and nothing merged). Units already over the cap stay as they are.
// Pure, with no node: imports, so the mod can load it.

// The default cap; git-config.json unfinished_units sets another, and 0 turns the cap off.
export const UNFINISHED_UNITS_DEFAULT = 100;
export const CAP_SETTING = "unfinished_units";

// The cap a git config sets: a non-negative integer, else the default.
export const capOf = (config) => (Number.isInteger(config?.[CAP_SETTING]) && config[CAP_SETTING] >= 0 ? config[CAP_SETTING] : UNFINISHED_UNITS_DEFAULT);

// How many units are unfinished: the open one, if any, and every parked one but those only queued for their [HUMAN] task.
export const unfinishedCount = ({ open = false, entries = [] } = {}) => (open ? 1 : 0) + entries.filter((entry) => entry?.queued !== true).length;

// Whether the cap holds new work: on, and the unfinished units at it or past it.
export const capHolds = ({ count, cap } = {}) => Number.isInteger(cap) && cap > 0 && Number.isInteger(count) && count >= cap;

// The words the PLAN block, the page and pb plan next --dry-run say while the cap holds: "no new unit: 3 unfinished, cap 3".
export const capLine = ({ count, cap }) => `no new unit: ${count} unfinished, cap ${cap}`;

// What FOR YOU and the session say when every unfinished unit waits on the human: "3 units wait for you; no new unit until
// one finishes".
export const capWaitWords = (waiting) => `${waiting} ${waiting === 1 ? "unit waits" : "units wait"} for you; no new unit until one finishes`;

// Why no new unit opened, in a sentence for the session and pb's refusals.
export const capReason = ({ count, cap }) => `${count} units are unfinished, at the cap of ${cap} (git-config.json ${CAP_SETTING}), so no new unit opens until one finishes: published, or ended`;
