// The planning draft as one page: whichever planning steps have written their state (requirements, architecture, tracer
// bullets, the sequenced tasks of plan.md), each a section, the newest first and marked, so the human talks the draft
// through with all of it in front of them. pb plan draft writes it before every planning question. Pure; no I/O.
import { CONTROLS, CONTROLS_SCRIPT, PAGE_CSS, escape, pill } from "./page-design.mjs";
import { parsePlan } from "./plan.mjs";

const DRAFT_STYLE = `header{display:flex;flex-direction:column;gap:8px;padding-bottom:12px;border-bottom:1px solid var(--line)}
section{display:flex;flex-direction:column;gap:10px}
section h2{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
ul,ol{margin:0;padding-left:22px;display:flex;flex-direction:column;gap:4px}
.text{white-space:pre-wrap}
.card{display:flex;flex-direction:column;gap:6px}`;

// pb plan draft opens the page once; after that it rewrites the file and the open page reloads itself every few seconds,
// back at the reader's place, so a refresh never opens another tab. Storage can be off, so the place is only a nicety.
const RELOAD_SCRIPT = `<script>(() => { const key = "pb-draft-scroll"; try { const y = Number(sessionStorage.getItem(key)); if (y > 0) window.scrollTo(0, y); } catch {} setInterval(() => { try { sessionStorage.setItem(key, String(window.scrollY)); } catch {} location.reload(); }, 5000); })();</script>`;

const list = (items) => (Array.isArray(items) ? items : []);
const text = (words) => `<p class="text">${escape(words)}</p>`;
const bullets = (items, item = (x) => escape(x)) => (list(items).length > 0 ? `<ul>${list(items).map((x) => `<li>${item(x)}</li>`).join("")}</ul>` : "");
const labelled = (label, html) => (html ? `<h3>${escape(label)}</h3>\n${html}` : "");
const line = (label, words) => (words ? `<p><strong>${escape(label)}:</strong> ${escape(words)}</p>` : "");

const PRIORITIES = ["must", "should", "could", "won't"];
const byPriority = (requirements) => {
  const known = PRIORITIES.map((priority) => [priority, requirements.filter((r) => r.priority === priority)]);
  const other = requirements.filter((r) => !PRIORITIES.includes(r.priority));
  return [...known, ["other", other]].filter(([, rs]) => rs.length > 0);
};
const requirementItem = (r) => `${escape(r.id ?? "")} · ${escape(r.description)}${r.source ? ` <span class="facts">(${escape(r.source)})</span>` : ""}`;

function requirementsHtml(doc) {
  const groups = byPriority(list(doc.requirements)).map(([priority, rs]) => labelled(`${priority[0].toUpperCase()}${priority.slice(1)}`, bullets(rs, requirementItem)));
  return [doc.summary ? text(doc.summary) : "", ...groups, labelled("Constraints", bullets(doc.constraints)),
    labelled("Unknowns", bullets(doc.unknowns, (u) => `${escape(u.id ?? "")} · ${escape(u.description)}${u.suggested_action ? ` <span class="facts">→ ${escape(u.suggested_action)}</span>` : ""}`))].filter(Boolean).join("\n");
}

function architectureHtml(doc) {
  const docs = [...list(doc.docs_created).map((d) => `created ${d.path}: ${d.description ?? ""}`), ...list(doc.docs_updated).map((d) => `updated ${d.path}: ${d.changes ?? ""}`)];
  return [doc.architectural_context ? text(doc.architectural_context) : "",
    labelled("Key decisions", bullets(doc.key_decisions, (d) => `<strong>${escape(d.decision)}</strong>${d.rationale ? ` · ${escape(d.rationale)}` : ""}`)),
    labelled("Affected components", bullets(doc.affected_components)), labelled("Documents", bullets(docs))].filter(Boolean).join("\n");
}

function tracerBulletsHtml(doc) {
  return list(doc.tracer_bullets).map((tb) => `<div class="card"><h3>${escape(tb.id)}: ${escape(tb.name)}</h3>
${tb.goal ? text(tb.goal) : ""}${line("You can then", tb.demo)}${line("Run it with", tb.entry_point)}${line("Check it by", tb.verification)}${list(tb.depends_on).length > 0 ? line("Depends on", list(tb.depends_on).join(", ")) : ""}${tb.includes_spike ? line("Spike first", tb.spike_description) : ""}
${bullets(tb.tasks_summary)}</div>`).join("\n");
}

function tasksHtml(planText) {
  const { units } = parsePlan(planText);
  if (units.length === 0) return `<pre class="text">${escape(planText)}</pre>`;
  return units.map((unit) => `<div class="card"><h3>${escape(unit.tracer ? `${unit.tracer} · ${unit.unit}` : unit.unit)}</h3>
<ol>${unit.tasks.map((task) => `<li><strong>${escape(task.title)}</strong>${task.body ? text(task.body) : ""}</li>`).join("")}</ol></div>`).join("\n");
}

// The planning steps in the order they run; each draws its state file when it is there.
const STEPS = [
  { key: "requirements", title: "Requirements", html: requirementsHtml },
  { key: "architecture", title: "Architecture", html: architectureHtml },
  { key: "tracerBullets", title: "Tracer bullets", html: tracerBulletsHtml },
  { key: "planText", title: "Tasks", html: tasksHtml, name: "tasks" },
];

// The steps whose state is there, by name, in the order they run.
export const draftSteps = (state) => STEPS.filter(({ key }) => state[key]).map(({ key, name }) => name ?? key);

// state: the planning state read so far (config, requirements, architecture, tracerBullets as parsed JSON; planText as the
// plan.md text), each absent until its step writes it.
export function renderPlanDraftPage(state = {}) {
  const present = STEPS.filter(({ key }) => state[key]);
  const toCome = STEPS.filter(({ key }) => !state[key]).map(({ title }) => title);
  const newest = present.at(-1);
  const sections = present.reverse().map((step) => (step === newest
    ? `<section class="box is-waiting newest"><h2>${escape(step.title)} ${pill("waiting", "newest · talk it through")}</h2>\n${step.html(state[step.key])}\n</section>`
    : `<section class="card"><details open><summary><h2>${escape(step.title)}</h2></summary>\n${step.html(state[step.key])}\n</details></section>`));
  const title = state.config?.plan_name || "The plan so far";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Plan draft</title>
<style>
${PAGE_CSS}
${DRAFT_STYLE}
</style></head>
<body>
<main>
<header>
<h1>${escape(title)}</h1>
<p>${escape("The draft plan so far, the newest step first. Talk it through in the Claude Code session: say what to change, add or drop.")}</p>
${toCome.length > 0 ? `<p class="facts">${escape(`Still to come: ${toCome.join(" · ")}`)}</p>\n` : ""}${CONTROLS}
</header>
${sections.length > 0 ? sections.join("\n") : `<p class="muted">${escape("Nothing written yet: the first planning step writes the requirements.")}</p>`}
</main>
${CONTROLS_SCRIPT}
${RELOAD_SCRIPT}
</body></html>`;
}
