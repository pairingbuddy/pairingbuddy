// A wait on a line only the human types: a pb refusal whose only way through is a pb human verb (run/human-wait.json).
// Pure, no node: imports, so the mod can import it. The views read it as the question waiting on the human, so STATUS,
// the band, the alert and the status line say WAITING FOR YOU with what to type, instead of "working" while nothing
// moves.

import { DOOR, doorChoice } from "./human-door.mjs";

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
// question waiting on the human.
export function withHumanWait(ledger, { refusal } = {}) {
  if (ledger?.stop || ledger?.needsHuman || !refusal?.verb) return ledger;
  if (Array.isArray(refusal.lines) && refusal.lines.length === 0) return refusal.seq === (ledger?.seq ?? null) ? { ...(ledger ?? {}), needsHuman: repeatWait(refusal) } : ledger;
  return { ...(ledger ?? {}), needsHuman: refusalWait(refusal) };
}

// The hits of pb publish's last leak check (run/leak-findings.json) the human has not allowed (run/leak-allowed.json).
export function unallowedLeaks(findings, allowed) {
  const through = new Set((Array.isArray(allowed) ? allowed : []).map((hit) => hit?.fingerprint));
  return (Array.isArray(findings) ? findings : []).filter((hit) => !through.has(hit?.fingerprint));
}

// The refusal's words: each hit, what to do, and the one decision for all of them (line(verb) gives the human's choice).
export function leakRefusalText(pending, line) {
  const hits = pending.map(({ n, kind, shown, where }) => `${n}. ${kind} ${shown} in ${where}`).join("; ");
  return `not published: what would leave the machine looks like it holds a secret or personal data: ${hits}. Nothing was pushed or opened, and no attempt was used. Take it out (rewrite the commit, or the draft) and run the same pb command again. If they are false alarms, only the human can let them through, with one decision for all ${pending.length}: ${line("leak allow all")}, or ${line("leak refuse")} to have them taken out`;
}

// The wait on a line only the human types that a run stands on (progress rule 3): leak hits not allowed are one by
// themselves, whether or not pb kept the refusal that named them (a session that starts its stage again loses it), else
// the kept refusal. refusal: run/human-wait.json; findings, allowed: the leak check's two files.
const LEAK_ARGVS = [["leak", "allow", "all"], ["leak", "refuse"]];
export function humanWaitOf({ refusal, findings, allowed } = {}) {
  const pending = unallowedLeaks(findings, allowed);
  if (pending.length === 0) return refusal ?? undefined;
  return { verb: "publish", message: leakRefusalText(pending, (verb) => `pb human ${verb}`), lines: LEAK_ARGVS.map((argv) => `pb human ${argv.join(" ")}`), actions: LEAK_ARGVS.map((argv) => ({ label: doorChoice(argv).label, argv })) };
}

// A step pb status --action names as a refusal, since its precondition fails on the run as it stands
// (shared-node/preconditions.mjs): the views say WAITING with its reason until status names a step again. The views read
// the ledger only.
function repeatWait(refusal) {
  return { gate: HUMAN_LINE, why: `pb ${refusal.verb} would refuse as the run stands`, detail: String(refusal.message ?? ""), options: ["Tell the session how to go on, or say why it should not"], seq: seqOf(refusal.at, 1) };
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
