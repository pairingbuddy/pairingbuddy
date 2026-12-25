// Everything that waits on the human: the unit's questions list (run/unit.json, or run/plan-questions.json with no unit
// open), then the project's config proposals (withProposals). Its kind decides what can be done with an entry: a question
// (no kind, as an older pb wrote them) is answered and settled (questions.mjs); a note, what the rework limits left for the draft (rework-limits.mjs), is read at G:publish and
// never answered or settled; a proposal, a config change the session proposed, is applied or refused with its own line,
// its status on the entry. humanQueue is the one reader. Pure, with no imports but the pure approval summary, so the mod
// can load it.
import { approvalSummary } from "./approval-summary.mjs";

const KINDS = ["question", "note", "proposal"];
export const kindOf = (entry) => (KINDS.includes(entry?.kind) ? entry.kind : "question");

// A config proposal is the project's, not a run's: one store (run/proposals.json) no run's or unit's end removes, its
// number n never given to another change. Its proposals come after the record's entries, so a question keeps its number.
export const withProposals = (record, store) => (store?.proposals?.length > 0 ? { ...record, questions: [...(record?.questions ?? []), ...store.proposals] } : record);

// Every entry the record's queue holds, each with its kind and its number as /pb-questions shows it.
export const humanQueue = (record) => (Array.isArray(record?.questions) ? record.questions : []).map((entry, i) => ({ ...entry, kind: kindOf(entry), number: i + 1 }));

export const notesOf = (record) => humanQueue(record).filter(({ kind }) => kind === "note");
export const proposalsOf = (record) => humanQueue(record).filter(({ kind }) => kind === "proposal");

// The record with open notes added, each { gate, task, note }.
export const withNotes = (record, notes) => (notes.length === 0 ? record : { ...record, questions: [...(record.questions ?? []), ...notes.map((note) => ({ kind: "note", ...note }))] });

// The config changes pb applied that still stand, each with its summary (what it changed and why), the unit it was made
// in and the line that reverses it: nothing waits on them, and the end review lists them (unit: only that unit's).
export const pbConfigChanges = (record, unit = null) =>
  proposalsOf(record).filter(({ status, unit: madeIn }) => status === "applied" && (unit === null || madeIn === unit)).map((entry) => ({ n: entry.n, summary: approvalSummary(entry), ...(typeof entry.unit === "string" ? { unit: entry.unit } : {}), reverse: entry.lines?.reverse ?? null }));
