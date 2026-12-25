// Where a parked unit's files are. Parking moves the unit's run folder (its PR body, question.md, the run's task and
// whatever else it wrote) and its task.json to .pairingbuddy/parked/<id>/.pairingbuddy/, so a path its stored question or
// answer names under the root's run/ is that copy while it is parked. The stored text keeps the run/ paths: they hold again
// once the unit is taken up, so only what is shown of a parked unit is mapped. Pure, with no imports, so the mod can load it.

// What stays in the root's run/ when a unit is parked: the repo's own files and the session's, not the unit's. The config
// record is config-known.mjs's KNOWN_FILE, parked-place.json what a unit taken up again carries of its queue place, and
// session-mode.json the session's auto verdict (session-mode.mjs SESSION_MODE_FILE), skips.json the steps the session
// skipped (route-skip.mjs SKIPS_FILE), ready.json the stamp of the state pb last made the checkout ready in
// (ready-stamp.mjs READY_FILE).
const STAYS = new Set([".gitignore", "home-repo.json", "config-known.json", "jobs", "parked-place.json", "session-mode.json", "skips.json", "ready.json"]);
export const staysInRun = (name) => STAYS.has(name) || name.startsWith("stop-notice-");

// A run/ path's first name (trailing punctuation dropped), or the unit's task.json; never one already under parked/<id>/.
const RUN_PATH = /(?<!\/parked\/[^/\s]+\/)\.pairingbuddy\/(?:run\/([^\s/"'`()<>,;]+)|task\.json)/g;
const firstName = (name) => name.replace(/[.,:;!?]+$/, "");

function mapText(text, id) {
  return text.replace(RUN_PATH, (whole, name) => (name !== undefined && staysInRun(firstName(name)) ? whole : `.pairingbuddy/parked/${id}/${whole}`));
}

// value with every path in its strings, at any depth, naming the parked unit id's copy.
export function parkedPaths(value, id) {
  if (typeof value === "string") return mapText(value, id);
  if (Array.isArray(value)) return value.map((item) => parkedPaths(item, id));
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, parkedPaths(item, id)]));
  return value;
}
