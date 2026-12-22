// The questions page /pb-questions writes under the reports folder and opens: every question set aside for the human on the
// open unit, in full, and those already answered, and the open notes of the human's queue (human-queue.mjs).
// "/pb-questions see all" opens it, to look before answering. Pure; no I/O.
import { humanQueue, notesOf, pendingProposals } from "./human-queue.mjs";
import { escape, PAGE_CSS, pill } from "./page-design.mjs";
import { likelySettledQuestions, openQuestions, taskTitle } from "./questions.mjs";

const HOW = "To answer: type /pb-questions in the Claude Code session; it goes straight to the first question. You can stop at any question.";

// Each question a box in its state's colour: open ones amber (they wait for you), answered ones green and folded.
const QUESTION_STYLE = `header{display:flex;flex-direction:column;gap:8px;padding-bottom:12px;border-bottom:1px solid var(--line)}
ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:12px}
.question{--state:var(--amber);border:1px solid var(--line);border-left:4px solid var(--state);background:color-mix(in srgb,var(--state) 7%,var(--surface));border-radius:6px;padding:12px 14px;display:flex;flex-direction:column;gap:4px}
.question.answered{--state:var(--pass);background:var(--surface)}
.answered summary{color:var(--muted)}
.answered details{display:flex;flex-direction:column;gap:6px}
.answered details[open] summary{margin-bottom:6px;color:var(--fg)}`;

const isAnswered = (question) => typeof question.answer === "string";

function openItem(question, n) {
  const who = [question.step, question.gate].filter(Boolean).join(" at ");
  return `<li class="question">
<p><strong>${n}. ${escape(question.ambiguity)}</strong></p>
<p class="facts">${escape([taskTitle(question.task), who, question.asked > 1 ? `asked ${question.asked} times` : "", question.likelySettled === true ? "probably settled" : ""].filter(Boolean).join(" · "))}</p>
${(Array.isArray(question.notes) ? question.notes : []).map((note) => `<p class="facts">Also asked as: ${escape(note)}</p>\n`).join("")}</li>`;
}

// When it was answered, to the minute in UTC, as pb stamps answeredAt; nothing when the stamp does not read as a time.
function whenAnswered(at) {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(String(at ?? ""));
  return match ? `answered ${match[1]} ${match[2]} UTC` : "";
}

// The rework task's name, without the question its title repeats after the unit's name ("Rework 1 in <unit>: <question>").
function reworkName(title, unitName) {
  const text = String(title ?? "");
  const head = /^Rework \d+ in /.exec(text);
  if (!head || !unitName || !text.startsWith(`${head[0]}${unitName}: `)) return text;
  return `${head[0]}${unitName}`;
}

// What came of the answer: the rework task it led to, no rework, or not weighed yet (settled at the next task boundary).
function outcome(question, unitName) {
  if (question.settled === "rework") return `led to rework: ${reworkName(question.rework, unitName)}`.trim();
  if (question.settled === "keep") return "no rework needed";
  return "not yet weighed";
}

// One line of a question, for the folded summary of an answered one.
const oneLine = (text, width = 90) => {
  const line = String(text ?? "").replace(/\s+/g, " ").trim();
  return line.length > width ? `${line.slice(0, width - 1)}…` : line;
};

// An answered question keeps its place in the list, folded and dimmed: opening it shows the question, the answer and what came of it.
const answeredItem = (question, n, unitName) => {
  const facts = [whenAnswered(question.answeredAt), outcome(question, unitName)].filter(Boolean).join(" · ");
  return `<li class="question answered"><details>
<summary>${n}. ✓ Answered · ${escape(oneLine(question.ambiguity))}</summary>
<p>${escape(question.ambiguity)}</p><p class="facts">${escape(taskTitle(question.task))}</p><p>${question.answeredBy === "pb" ? "pb&#39;s answer" : "Your answer"}: ${escape(question.answer)}</p><p class="facts">${escape(facts)}</p>
</details></li>`;
};

// A finding the triage accepted with a note: never asked, listed so the human sees every finding.
const acceptedItem = ({ task, finding, note }) => `<li class="question answered"><p>${escape(finding)}</p><p class="facts">${escape(taskTitle(task))} · ${escape(note)}</p></li>`;

// An open note a follow-up's review left (shared-node/rework-cap.mjs): what it is and where, under the task that left it.
const noteItem = ({ task, note }) => `<li class="question"><p>${escape(note)}</p><p class="facts">${escape(taskTitle(task))}</p></li>`;

// A parked unit that waits on the human, as /pb-questions asks about it (shared-node/parked-view.mjs).
// The dialog bounds each part of a stop's evidence; the page shows it whole (shared-node/ask-evidence.mjs).
const evidenceWhole = (evidence) => {
  if (evidence === undefined) return "";
  const list = (title, items) => (items?.length > 0 ? `<p class="facts">${escape(title)}</p>\n<ul>${items.map((item) => `<li>${escape(item)}</li>`).join("")}</ul>\n` : "");
  return `${list("Every test that failed", evidence.failed)}${list("Where", evidence.where)}${evidence.diff ? `<pre>${escape(evidence.diff)}</pre>\n` : ""}`;
};
const parkedItem = ({ unit, what, ask, options, evidence }) => `<li class="question">
<p><strong>${escape(unit)}: ${escape(what)}</strong></p>
<p style="white-space:pre-wrap">${escape(ask)}</p>
${evidenceWhole(evidence)}${options.length > 0 ? `<p class="facts">${escape(options.join(" · "))}</p>\n` : ""}</li>`;

// A config change waiting on the human: what it changes and why, then the lines that apply and refuse it.
const changeItem = ({ summary, apply, refuse }) => `<li class="question"><p>${escape(summary)}</p>
<p class="facts">Apply or refuse it in /pb-questions, or type <code>${escape(apply)}</code> or <code>${escape(refuse)}</code></p></li>`;

// unit: the open unit record (run/unit.json), or null when none is open. parked: the parked units that wait on the human,
// listed first: pb went on past them.
export function renderQuestionsPage({ unit, parked = [] } = {}) {
  const questions = humanQueue(unit).filter(({ kind }) => kind === "question");
  const { count } = openQuestions(unit);
  const answeredCount = questions.filter(isAnswered).length;
  const settled = likelySettledQuestions(unit).length;
  const accepted = Array.isArray(unit?.acceptedFindings) ? unit.acceptedFindings : [];
  const notes = notesOf(unit);
  const changes = pendingProposals(unit);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Questions for you</title>
<style>
${PAGE_CSS}
${QUESTION_STYLE}
</style></head>
<body>
<main>
<header>
<h1>QUESTIONS FOR YOU</h1>
<p>${pill("waiting", `${count} open`)}${answeredCount > 0 ? ` · ${pill("done", `${answeredCount} answered`)}` : ""}${unit?.unit ? ` · ${escape(unit.unit)}` : ""}</p>
<p>${escape(HOW)}</p>
${settled > 0 ? `<p>${escape(`${settled} probably settled: ${settled === 1 ? "its task" : "their tasks"} ended with the full suite passing. Close them at once from /pb-questions.`)}</p>\n` : ""}</header>
${parked.length > 0 ? `<h2>PARKED UNITS WAITING FOR YOU</h2>\n<ul>\n${parked.map(parkedItem).join("\n")}\n</ul>\n` : ""}${changes.length > 0 ? `<h2>CONFIG CHANGES WAITING FOR YOU</h2>\n<ul>\n${changes.map(changeItem).join("\n")}\n</ul>\n` : ""}<ul>
${questions.map((question) => (isAnswered(question) ? answeredItem(question, question.number, unit?.unit) : openItem(question, question.number))).join("\n")}
</ul>
${notes.length > 0 ? `<h2>OPEN NOTES</h2>\n<p>${escape("What the review of the unit's one follow-up rework found. pb reworks none of it on its own: publish with them, or reply at publish with what to rework.")}</p>\n<ul>\n${notes.map(noteItem).join("\n")}\n</ul>\n` : ""}${accepted.length > 0 ? `<h2>ACCEPTED WITHOUT ASKING</h2>\n<p>${escape("Findings a review left that change no behaviour, or repeat one already fixed. Nothing to answer; a reply at publish can still rework them.")}</p>\n<ul>\n${accepted.map(acceptedItem).join("\n")}\n</ul>\n` : ""}</main>
</body></html>`;
}
