// A stranded stage: active, but the session that ran it is gone (killed, or closed mid-stage), so nothing will finish it and
// only the human can move the run on, by adopting it. Pure, no node: imports, so the mod can import it.
//
// The rule, from what the mod can see: the stage is active, no stop or question stands, no agent this session spawned is still
// running, and nothing has moved for STRANDED_MS: not the owner (its lastSeen), the stage's start, the ledger's last write (a
// test run, a checkpoint or a return lands there) or this session's last spawn. The owner's lastSeen alone is not enough: a
// session blocked in a long Workflow call makes no tool call of its own, so its lastSeen stands still while its agents work,
// and they write the ledger. STRANDED_MS is pb human adopt's own "seen recently" span, so once the pane says take over, a
// plain adopt does it. Quiet alone never says the session is gone: the gone rule (ownerGone) needs positive evidence too.
export const STRANDED_MS = 10 * 60_000;

// The gate-like id the stranded stage stands under in needsHuman, as a permission prompt does.
export const STRANDED_GATE = "stranded";
const STRANDED_LINE = "take over the run: its session is gone";

// The same stage, when this session ran its agents and none still runs: the session is alive (the views run in it), and
// only the stage's workflow ended without finishing, so the way on is to restart the stage, not to take the run over.
export const WORKFLOW_ENDED_GATE = "workflow-ended";
const WORKFLOW_ENDED_LINE = "restart the step: its workflow ended without finishing";
export const RESTART_LINE = "tell Claude to restart it: pb stage fail, then pb status --action";

const STRANDED_LINES = { [STRANDED_GATE]: STRANDED_LINE, [WORKFLOW_ENDED_GATE]: WORKFLOW_ENDED_LINE };

// The plain words for the stranded gates, or undefined for any other gate.
export const strandedLine = (gate) => STRANDED_LINES[gate];

const timeOf = (time) => (typeof time === "string" ? Date.parse(time) : typeof time === "number" ? time : NaN);

// Whether the ledger's active stage is stranded at `now`. ledgerWrittenMs: when the ledger was last written; spawnAt: this
// session's last spawn's start; spawnRunning: an agent this session spawned has not finished.
// When the stage last moved, in ms, or NaN when nothing says.
const lastMoved = (ledger, { ledgerWrittenMs, spawnAt }) => {
  const moved = [ledger.owner?.lastSeen, ledger.stage?.startedAt, ledgerWrittenMs, spawnAt].map(timeOf).filter(Number.isFinite);
  return moved.length > 0 ? Math.max(...moved) : NaN;
};

// The ledger version this rule reads (shared-node/ledger.mjs LEDGER_VERSION; the mod cannot import that file, which uses node:).
export const KNOWN_LEDGER_VERSION = 1;

// Whether nothing moved the active stage for STRANDED_MS, with no agent of this session still on it.
function isQuiet(ledger, { now, ledgerWrittenMs, spawnAt, spawnRunning = false }) {
  if (!ledger || ledger.stop || ledger.needsHuman || ledger.stage?.status !== "active" || spawnRunning) return false;
  if (!Number.isFinite(now)) return false;
  const moved = lastMoved(ledger, { ledgerWrittenMs, spawnAt });
  return Number.isFinite(moved) && now - moved > STRANDED_MS;
}

// The gone rule. Red STOPPED is a strong claim, so it stands only on positive evidence: the ledger is of the version this
// code reads, its owner is another session named in it, seen at a readable time, and this session knows its own id. The
// session showing the pane is alive, so a run it owns is never one whose session is gone, also when it saw none of the
// stage's agents: a mod reload (a pb bump with no restart) empties that memory while the workflow runs on. A missing, old or
// half-written owner record, or a run just opened or switched (unowned), is no evidence, and nothing is claimed.
// self: this session's id.
// seen.ownerProbe: what this host says of the owner's recorded process ({ host, start }), when it was probed. A live process
// there is the owner still at work (a long Workflow call writes no ledger), so it is never claimed gone.
function ownerGone(ledger, self, ownerProbe) {
  const owner = ledger.owner;
  if (!isOtherOwner(ledger, self)) return false;
  if (ownerProcessAlive(owner, ownerProbe) === true) return false;
  return Number.isFinite(timeOf(owner.lastSeen));
}

// The ledger is one this code reads and its owner is another session, named; self: this session's id.
function isOtherOwner(ledger, self) {
  const owner = ledger.owner;
  if (ledger.v !== KNOWN_LEDGER_VERSION || typeof self !== "string" || self === "") return false;
  return Boolean(owner) && typeof owner === "object" && typeof owner.sessionId === "string" && owner.sessionId !== "" && owner.sessionId !== self;
}

// ---------- the owner's process ----------
// The owner record carries the owning session's process (owner.process, written by the session's own hooks): its pid, the
// pid's start time as ps prints it (lstart), so a pid the system handed to another process later is not read as the owner,
// and the host, so a record written on another machine is never judged by this one's pids. The record is versioned (v) and
// optional: an older owner record has none, and every rule then keeps what it said before.
export const OWNER_PROCESS_VERSION = 1;

const isPid = (pid) => Number.isInteger(pid) && pid > 0;
const isText = (value) => typeof value === "string" && value !== "";

// The owner's recorded process, or null when the record has none this code reads.
const processOf = (owner) => {
  const process = owner?.process;
  if (!process || typeof process !== "object" || process.v !== OWNER_PROCESS_VERSION) return null;
  return isPid(process.pid) && isText(process.start) && isText(process.host) ? process : null;
};

// Whether the owner's recorded process still runs: true when this host has its pid with the recorded start time, false when
// the pid is gone or now another process's (another start time), null when nothing can be told (no process recorded, an
// older record, recorded on another host, or not probed). probe: { host, start } of this host, start being the recorded
// pid's start time now, null when no process has that pid. Pure.
export function ownerProcessAlive(owner, probe) {
  const process = processOf(owner);
  if (process === null || !probe || typeof probe !== "object" || probe.host !== process.host || probe.start === undefined) return null;
  return probe.start === process.start;
}

// The pid the pane asks this host about: only for a quiet stage another session owns with a process recorded, so nothing is
// run while the rule would not claim anything anyway. Null when no probe is due.
export function ownerProbePid(ledger, seen) {
  if (!isQuiet(ledger, seen) || !isOtherOwner(ledger, seen.self)) return null;
  return processOf(ledger.owner)?.pid ?? null;
}

// Why pb human adopt needs --force, or null when a plain adopt takes the run: "alive" while the owner's process runs on this
// host (a session blocked in a long Workflow call is still there, however long ago it was seen), else "recent" while it was
// seen within the span. A dead process is required, never a way past the span. alive: ownerProcessAlive's answer.
export function adoptNeedsForce({ alive, seenRecently }) {
  if (alive === true) return "alive";
  return seenRecently ? "recent" : null;
}

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "fish", "ksh", "tcsh", "csh"]);
const isShell = (comm) => SHELLS.has(String(comm ?? "").split("/").at(-1).replace(/^-/, ""));

// The session's process as the owner record keeps it, from the hook's ancestors ({ pid, start, comm }, its parent first):
// the nearest that is not a shell. Claude Code starts each hook through a shell or directly, and the session's process
// (claude, or node running it) lives as long as the session, while the hook and any shell between live for one call.
// Null when there is no such ancestor or no host.
export function sessionProcessOf(chain, host) {
  if (!isText(host)) return null;
  const found = (chain ?? []).find(({ comm }) => !isShell(comm));
  if (!found || !isPid(found.pid) || !isText(found.start)) return null;
  return { v: OWNER_PROCESS_VERSION, pid: found.pid, start: found.start, host };
}

export function isStranded(ledger, seen) {
  return isQuiet(ledger, seen) && ownerGone(ledger, seen.self, seen.ownerProbe);
}

// The line that takes the run over, through the project's shim (shared-node/verbs.mjs SHIM, written by pb run open). The owner
// was not seen for STRANDED_MS, so adopt needs no --force.
export const TAKE_OVER_LINE = "type: !.pairingbuddy/bin/pb human adopt";

// The ledger as the views read it: a stranded stage is the question waiting on the human. Its seq is the ledger's, which
// stands while nothing writes it, so the alert fires once. seen.shim: the shim is there, so the take-over line can name it.
// pausedAt: the last move, where SPENT's clock stops (glance's pausedAtOf).
// seen.stageRanHere: this session spawned agents of the active stage, so its workflow, not its session, is what ended.
// A workflow this session saw start (stageRanHere) and saw end (no agent still running) is evidence of its own, whoever owns
// the run; the take-over line needs the gone rule's.
export function withStranded(ledger, seen) {
  if (!isQuiet(ledger, seen)) return ledger;
  const pausedAt = lastMoved(ledger, seen);
  if (seen.stageRanHere) return { ...ledger, pausedAt, needsHuman: { gate: WORKFLOW_ENDED_GATE, reason: WORKFLOW_ENDED_LINE, seq: ledger.seq, fix: RESTART_LINE } };
  if (!ownerGone(ledger, seen.self, seen.ownerProbe)) return ledger;
  return { ...ledger, pausedAt, needsHuman: { gate: STRANDED_GATE, reason: STRANDED_LINE, seq: ledger.seq, ...(seen.shim ? { fix: TAKE_OVER_LINE } : {}) } };
}
