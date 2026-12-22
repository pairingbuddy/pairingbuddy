// A wait on a line only the human types: a pb refusal whose only way through is a pb human verb (run/human-wait.json).
// Pure, no node: imports, so the mod can import it. The views read it as the question waiting on the human, so STATUS,
// the band, the alert and the status line say WAITING FOR YOU with what to type, instead of "working" while nothing
// moves. The session's config proposals wait on the human too, but hold nothing up before G:publish: the views list them
// (human-queue.mjs pendingProposals) while the run goes on.

import { DOOR } from "./human-door.mjs";

// The gate-like id the wait stands under in needsHuman.
export const HUMAN_LINE = "human-line";

// The file under .pairingbuddy/run/ where pb keeps the last refusal that hands the human a typed line.
export const HUMAN_WAIT_FILE = "human-wait.json";

// Its seq is the time it was raised, so the alert sounds once for one wait and again for the next; n stands in without one.
const seqOf = (at, fallback) => (Number.isFinite(Date.parse(at)) ? Date.parse(at) : fallback);

// A human action (refusal.actions, human-door.mjs) is picked in /pb-questions; any other line (a full test run) is typed.
function refusalWait(refusal) {
  const actions = Array.isArray(refusal.actions) ? refusal.actions.filter((action) => typeof action?.label === "string") : [];
  const lines = (Array.isArray(refusal.lines) ? refusal.lines.filter((line) => typeof line === "string" && line !== "") : []).filter((line) => !/\bpb\S*\s+human\s/.test(line));
  const why = actions.length > 0 ? `answer what pb ${refusal.verb} asks in ${DOOR}` : `type the line pb ${refusal.verb} gave you`;
  return { gate: HUMAN_LINE, why, detail: String(refusal.message ?? ""), options: [...actions.map(({ label }) => `Pick "${label}" in ${DOOR}`), ...lines.map((line) => `Type ${line}`)], seq: seqOf(refusal.at, 1) };
}

// The ledger as the views read it: a refusal only the human's line clears, while no stop stands and no gate asks, is the
// question waiting on the human. A pending config proposal is not: the run goes on with the config as it stands, and only
// G:publish waits for the answer (pendingProposals).
export function withHumanWait(ledger, { refusal } = {}) {
  if (ledger?.stop || ledger?.needsHuman || !refusal?.verb) return ledger;
  if (Array.isArray(refusal.lines) && refusal.lines.length === 0) return refusal.seq === (ledger?.seq ?? null) ? { ...(ledger ?? {}), needsHuman: repeatWait(refusal) } : ledger;
  return { ...(ledger ?? {}), needsHuman: refusalWait(refusal) };
}

// A finishing verb pb refused on the run as it stands (shared-node/refused-verb.mjs): a rerun only repeats the refusal,
// so the views say WAITING with its reason until the run moves. The CLI also checks HEAD and the tree; the views read
// the ledger only.
function repeatWait(refusal) {
  return { gate: HUMAN_LINE, why: `pb ${refusal.verb} refused and would refuse again`, detail: String(refusal.message ?? ""), options: ["Tell the session how to go on, or say why it should not"], seq: seqOf(refusal.at, 1) };
}

// Where a typed line ends inside a refusal's words: the next clause ("; or …", ", then …"), the next sentence, or the end.
const LINE_END = /;\s|,\s+then\s|\.\s+(?=[A-Z])|\.?\s*$/;

// The lines a human types that a message holds, each from its typed prefix (typedCommand(root, "")) to where it ends.
export function humanLinesIn(message, prefix) {
  const text = String(message ?? "");
  const start = String(prefix ?? "").trimEnd();
  if (start === "") return [];
  const lines = [];
  for (let at = text.indexOf(start); at >= 0; at = text.indexOf(start, at + start.length)) {
    const rest = text.slice(at);
    const end = LINE_END.exec(rest.slice(start.length));
    lines.push(rest.slice(0, start.length + (end ? end.index : rest.length - start.length)).trim());
  }
  return lines;
}
