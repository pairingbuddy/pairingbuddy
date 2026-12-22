// Everything that waits on the human, in one store: the unit's questions list (run/unit.json, or run/plan-questions.json
// with no unit open). Its kind decides what can be done with an entry: a question (no kind, as an older pb wrote them) is
// answered and settled (questions.mjs); a note, what a follow-up's review left (rework-cap.mjs), is read at G:publish and
// never answered or settled; a proposal, a config change the session proposed, is applied or refused with its own line,
// its status on the entry. humanQueue is the one reader. Pure, with no imports but the pure approval summary, so the mod
// can load it.
import { approvalSummary } from "./approval-summary.mjs";

const KINDS = ["question", "note", "proposal"];
export const kindOf = (entry) => (KINDS.includes(entry?.kind) ? entry.kind : "question");

// Every entry the record's queue holds, each with its kind and its number as /pb-questions shows it.
export const humanQueue = (record) => (Array.isArray(record?.questions) ? record.questions : []).map((entry, i) => ({ ...entry, kind: kindOf(entry), number: i + 1 }));

export const notesOf = (record) => humanQueue(record).filter(({ kind }) => kind === "note");
export const proposalsOf = (record) => humanQueue(record).filter(({ kind }) => kind === "proposal");

// The record with open notes added, each { gate, task, note }.
export const withNotes = (record, notes) => (notes.length === 0 ? record : { ...record, questions: [...(record.questions ?? []), ...notes.map((note) => ({ kind: "note", ...note }))] });

// The config changes that wait on the human's apply or refuse, each with its summary (what it changes and why) and the
// lines to type. The run goes on with the config as it stands meanwhile; the views show them and G:publish asks before
// anything goes out.
export const pendingProposals = (record) =>
  proposalsOf(record).filter(({ status }) => status === "pending").map((entry) => ({ n: entry.n, summary: approvalSummary(entry), apply: entry.lines?.apply ?? null, refuse: entry.lines?.refuse ?? null }));
