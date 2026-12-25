// A session that runs one pb build while the CLI it calls is another: the plugin checkout moved under a running session.
// The session keeps the workflows, the mod and the hooks it loaded at its start, while every `node <plugin>/cli/pb.mjs`
// reads the new CLI, so the CLI's rules and the stages calling it can disagree. pb tells it by the build each side runs
// (shared-node/pb-build.mjs): the session's, recorded at SessionStart (shared-node/session-build.mjs), and the CLI's own.
// On a drift pb starts nothing new (the hooks refuse every start: shared-node/quiet-on-update.mjs), a stage already running
// finishes, and the run holds for the human until the session restarts on the new build. Pure, no node: imports, so the mod can import it.
import { HARD, routeOf } from "./auto-route.mjs";
import { PB_CHANGED } from "./stop-codes.mjs";

// The one line every message that asks for a restart uses. Claude Code refuses its restart command while Remote Control
// is connected, so the line names the way round: disconnect first, or exit, start again in this folder and resume.
export const RESTART_FIX = "Run /restart (if Remote Control is connected, disconnect it first, or exit Claude Code, start it again in this folder and run /resume), then go on.";

const known = (build) => typeof build === "string" && build !== "";

// A commit reads by its first 7 characters, a hash of pb's files (pb-build.mjs filesOf) by its prefix and 7 more, anything
// else by at most 12 characters, so the line stays short whatever the build is named.
export function shortBuild(build) {
  if (!known(build)) return "?";
  if (/^[0-9a-f]{40,64}$/.test(build)) return build.slice(0, 7);
  if (build.startsWith("files-")) return build.slice(0, 13);
  return build.length > 12 ? `${build.slice(0, 11)}…` : build;
}

// { from, to } when the CLI (running) is another build than the session loaded or the workflow was built from, else null.
// A build pb cannot name on either side is not judged: a session started before pb recorded builds runs as before.
export function buildDrift({ loaded = null, running = null, workflow = null } = {}) {
  if (!known(running)) return null;
  const from = [workflow, loaded].find((build) => known(build) && build !== running);
  return from === undefined ? null : { from, to: running };
}

// The restart must not be lost in a wall of text. The views lead with RESTART_HEAD in the stop colour, the fix right under
// it; the session leads its reply with RESTART_ALERT on its own line and says at most one short line more.
export const RESTART_HEAD = "⚠ restart needed";
export const RESTART_ALERT = `⚠ Restart needed: ${RESTART_FIX}`;

// What every start pb refuses while the session's build is not the build on disk says, on one line: a stage, a pb agent, a
// stage's args read, and the pb calls that open or take up work (shared-node/quiet-on-update.mjs).
export const restartFirstWords = ({ from, to }) => `pb was updated (${shortBuild(from)} → ${shortBuild(to)}): /restart first. ${RESTART_FIX}`;

export const driftWhy = ({ from, to }) => `pb changed under this session (${shortBuild(from)} → ${shortBuild(to)})`;

// What pb tells the session on a drift (the status action and the gate's refusal): what not starts is "no new stage" or
// "stage <id>".
export const driftAsk = (drift, held = "no new stage") =>
  `Start your reply with this exact line, on its own: "${RESTART_ALERT}" Add at most one more short line: nothing was lost or pushed, and after the restart the run goes on where it held. Say nothing else, then end the turn. (Why: ${driftWhy(drift)}, so the session runs an older pb than the one it calls, and ${held} starts.)`;

const isMarker = (marker) => marker !== null && typeof marker === "object" && known(marker.from) && known(marker.to);

// The ledger as the views read it: a standing marker is a stop, ahead of any other, since nothing pb says holds until the
// session restarts. Its seq is the marker's time, so the alert fires once for one move.
export function withBuildDrift(ledger, marker) {
  if (!ledger || !isMarker(marker)) return ledger;
  const at = Date.parse(marker.at ?? "");
  const why = driftWhy(marker);
  return { ...ledger, ...(Number.isFinite(at) ? { pausedAt: at } : {}), stop: { code: PB_CHANGED, reason: `${PB_CHANGED}: ${why}`, why, head: RESTART_HEAD, seq: Number.isFinite(at) ? at : 0, fix: `fix: ${RESTART_FIX}` } };
}

// The run as a drift leaves it: the run holds for the human and the restart is the only step named, a stage still running
// or not, so nothing pushes the session on (a stage that ends or is killed starts no other). Nothing is undone, so a
// restart resumes where it held.
export function driftOver(run, marker) {
  if (!isMarker(marker)) return run;
  const waits = routeOf({ kind: PB_CHANGED }) === HARD;
  return { ...run, pbChanged: true, humanHolds: waits, nothingCanGoOn: waits, action: driftAsk(marker) };
}
