// A task's tests as its scenarios and their test cases, each case with its state and a short plain why: the one model and
// renderer the task page (/pb-task) and the report's TESTS section read, so the two cannot drift apart. Pure; no I/O, no
// node: imports.
import { applyRenames } from "./test-renames.mjs";
import { shortName, testCounts } from "./now-building.mjs";
import { ALREADY_PASSED, ALREADY_PASSED_WHY, countSentence } from "./test-words.mjs";
import { escape, pill } from "./page-design.mjs";

// Each state a test case can be in: its words on the pill and the page look (page-design's state colours) it takes.
export const STATES = {
  proposed: { words: "proposed", look: "todo" },
  writing: { words: "writing test", look: "running" },
  red: { words: "RED", look: "running" },
  green: { words: "GREEN", look: "running" },
  refactor: { words: "refactor", look: "running" },
  done: { words: "done", look: "done" },
  already: { words: ALREADY_PASSED, look: "done" },
  cut: { words: "cut", look: "todo" },
  stopped: { words: "stopped", look: "failed" },
};

// A test pb kept itself, its first pass before any code shown to nobody, and one existing tests stand for.
const GUARD_WHY = {
  "no-human": "it passed before any code twice, so with no one to ask it was kept as a guard: check it",
  human: "it passed before any code again, and was kept as you chose",
};

function alreadyWhy(covered) {
  if (covered.guard === "existing") {
    const names = (Array.isArray(covered.existing) ? covered.existing : []).map(({ test_function: name }) => name).filter(Boolean);
    return `existing tests already check this${names.length ? `: ${names.join(", ")}` : ""}`;
  }
  // A record from before pb's proof says only that it passed.
  return GUARD_WHY[covered.guard] ?? (covered.proof ? ALREADY_PASSED_WHY : "it passed before any new code, so no new code was needed");
}

const PHASE_STATE = { RED: "writing", GREEN: "green", REFACTOR: "refactor" };
const PHASE_WHY = { writing: "writing the test, which must fail first", green: "writing the code that makes it pass", refactor: "it passes; tidying the code and the tests" };

// One test's state and why. cut: the cut entry for it; current: the step a run is on ({ item, phase }); halted: the run's stop,
// which lands on its item, else on the current test, unless it passes; started: whether a step already ran on it.
function stateOf(id, { record = {}, cut, current, halted, started }) {
  if (cut) return { state: "cut", why: `cut by ${cut.by === "pb" ? "pb" : "you"}${cut.reason ? `: ${cut.reason}` : ""}` };
  const isCurrent = current?.item === id;
  // A passed GREEN counts as done before a needed-no-new-code mark, as the pane's count (testCounts) has it.
  if (record.green?.passed === true) return isCurrent && current.phase === "REFACTOR" ? { state: "refactor", why: PHASE_WHY.refactor } : { state: "done", why: "it failed first, then passed with the new code" };
  if (record.covered?.done === true) return { state: "already", why: alreadyWhy(record.covered) };
  if (halted && (halted.item ?? current?.item) === id) return { state: "stopped", why: halted.why ?? halted.reason ?? "the run stopped on this test" };
  if (isCurrent && PHASE_STATE[current.phase]) return { state: PHASE_STATE[current.phase], why: PHASE_WHY[PHASE_STATE[current.phase]] };
  if (record.red?.done === true) return { state: "red", why: "it fails, as it should; its code comes next" };
  if (record.red || started) return { state: "writing", why: "its failing test is not right yet, so it is tried again" };
  return { state: "proposed", why: "not started yet" };
}

const cutOf = (cut) => new Map((Array.isArray(cut) ? cut : []).map((entry) => [typeof entry === "string" ? entry : entry?.id, typeof entry === "string" ? {} : entry ?? {}]));

// tree: scenarioTree's scenarios; rows: the placeholders return's test rows (test_id, test_case_id, scenario_id); tests: the
// ledger's tests block (perTest, renamed, cut); current: the step a run is on; halted: the run's stop; order: the test ids in
// the order pb runs them, which numbers the tests and lists those no row names; started: ids a step already ran on.
// Returns { groups: [{ id, description, rows }], now, counts }. Each row: { id (null for a case with no test yet), caseId,
// text, name, number, state, why, note, now }.
export function taskTests({ tree, rows, tests = {}, current = null, halted = null, order = [], started = [] } = {}) {
  const perTest = tests?.perTest && typeof tests.perTest === "object" ? tests.perTest : {};
  const cuts = cutOf(tests?.cut);
  const renamed = tests?.renamed && typeof tests.renamed === "object" ? tests.renamed : {};
  // Each row keeps the id it was listed under, so a renamed or split one can say so.
  const listed = applyRenames((Array.isArray(rows) ? rows : []).filter((r) => typeof r?.test_id === "string").map((r) => ({ ...r, base: r.test_id })), renamed);
  const ids = [...new Set([...order, ...listed.map((r) => r.test_id), ...Object.keys(perTest)])];
  const begun = new Set(started);
  const noteOf = (r) => {
    const to = renamed[r.base];
    if (!Array.isArray(to) || to.length === 0) return undefined;
    if (to.length === 1) return `renamed ${to[0].test_function}`;
    return `split ${listed.filter((other) => other.base === r.base).indexOf(r) + 1} of ${to.length}`;
  };
  const testRow = (id, extra = {}) => ({
    id,
    name: shortName(id),
    number: ids.indexOf(id) + 1,
    ...stateOf(id, { record: perTest[id], cut: cuts.get(id), current, halted, started: begun.has(id) }),
    now: current?.item === id,
    ...extra,
  });
  // The one count, the pane's: its tests (a case with no test yet is none), the cut ones off and counted, by testCounts.
  const countOf = (own) => ({ ...testCounts({ tests: own.filter((r) => r.id !== null && r.state !== "cut").map((r) => ({ test_id: r.id })), perTest }), cut: own.filter((r) => r.state === "cut").length });
  const placed = new Set();
  const scenarios = (Array.isArray(tree) ? tree : []).map((scenario) => ({
    id: scenario.id,
    description: scenario.description,
    rows: scenario.cases.flatMap((c) => {
      const own = listed.filter((r) => r.test_case_id === c.id && (r.scenario_id === undefined || r.scenario_id === scenario.id));
      if (own.length === 0) return [{ id: null, caseId: c.id, text: c.description, name: null, number: null, state: "proposed", why: "not started yet", now: false }];
      return own.map((r) => {
        placed.add(r.test_id);
        const note = noteOf(r);
        return testRow(r.test_id, { caseId: c.id, text: c.description, ...(note ? { note } : {}) });
      });
    }),
  }));
  const rest = ids.filter((id) => !placed.has(id));
  if (rest.length > 0) scenarios.push({ id: null, description: scenarios.length > 0 ? "Other tests" : "Tests", rows: rest.map((id) => testRow(id, { caseId: null, text: null })) });
  const groups = scenarios.map((group) => ({ ...group, counts: countOf(group.rows) }));
  const all = groups.flatMap((group) => group.rows);
  const counts = countOf(all);
  const nowRow = all.find((r) => r.now);
  const now = nowRow ? { ...nowRow, scenario: groups.find((group) => group.rows.includes(nowRow))?.description } : null;
  return { groups, now, counts };
}

// One test case's row: its state pill, its test (number and short name) or, with no test yet, nothing more, the case as the
// scenarios list wrote it, and the why. detail(id): the caller's extra for a test, { tries, more } as html: the tries fold
// away, the rest follows open. classes(row): extra classes for the article, ahead of its state's. anchor: whether the case
// worked on now is the page's #now.
function rowHtml(r, { detail, classes, anchor = true }) {
  const look = STATES[r.state].look;
  const cls = [...(classes?.(r) ?? []), `is-${look}`].join(" ");
  const head = r.id === null ? "" : `<h3><small>test ${r.number}</small> ${escape(r.name)}</h3>`;
  // A rename or split follows the name, quiet, so it never reads as the name.
  const note = r.note ? ` <span class="tt-note">· ${escape(r.note)}</span>` : "";
  const text = r.text ? `<p class="tt-text">${escape(r.text)}</p>` : "";
  const { tries = "", more = "" } = (r.id === null ? undefined : detail?.(r.id)) ?? {};
  const folded = `${tries ? `\n<details class="tries">\n<summary>tries</summary>\n${tries}\n</details>` : ""}${more ? `\n${more}` : ""}`;
  return `<article class="${cls}"${r.now && anchor ? ' id="now"' : ""}>\n<div class="tt-head">${pill(look, STATES[r.state].words)} ${head}${note}</div>\n${text}<p class="tt-why">${escape(r.why)}</p>${folded}\n</article>`;
}

// The scenarios as folds, each with its count in the pane's sentence (settled: the build is over), its test cases as rows.
// A group with work left (a test not passing, a case with no test yet), or the case worked on now, starts open; a finished
// one starts folded.
export function testGroupsHtml(model, { detail, classes, anchor, settled = false } = {}) {
  const groups = model.groups.map((group) => {
    const { total, done, covered } = group.counts;
    const finished = total > 0 && done + covered === total && !group.rows.some((r) => r.id === null);
    const open = !finished || group.rows.some((r) => r.now);
    const words = total > 0 ? countSentence({ ...group.counts, settled }) : "no tests yet";
    const state = finished ? "done" : group.rows.some((r) => STATES[r.state].look === "failed") ? "failed" : group.rows.some((r) => STATES[r.state].look === "running") ? "running" : "todo";
    return `<div class="tt-group is-${state}"><details${open ? " open" : ""}>\n<summary><h3>${escape(group.description)}</h3> <span class="tt-count">${escape(words)}</span></summary>\n${group.rows.map((r) => rowHtml(r, { detail, classes, anchor })).join("\n")}\n</details></div>`;
  });
  return `<div class="tt">\n${groups.join("\n")}\n</div>`;
}

// What is being worked on now, as a box at the top: the step and the case, linked to its row, with its scenario; else the step
// the run is on; else that nothing is running.
export function nowHtml(model, { step } = {}) {
  const now = model.now;
  if (now) {
    const what = now.text ?? now.name;
    return `<div class="box now is-${STATES[now.state].look}"><p><strong>Now</strong> ${pill(STATES[now.state].look, STATES[now.state].words)} <a href="#now">${escape(what)}</a></p>\n<p class="muted">${escape(now.why)}${now.scenario ? ` · in: ${escape(now.scenario)}` : ""}</p></div>`;
  }
  if (step) return `<div class="box now is-running"><p><strong>Now</strong> ${escape(step)}</p></div>`;
  return `<div class="box now is-todo"><p><strong>Now</strong> Nothing is running.</p></div>`;
}

// The task tests' own rules over the shared look: a group a card, each case a row with a stripe in its state's colour.
export const TASK_TESTS_CSS = `.tt{display:flex;flex-direction:column;gap:12px}
.tt-group{background:var(--surface);border:1px solid var(--line);border-left:4px solid var(--state,var(--line));border-radius:8px;padding:10px 14px}
.tt-group>details>summary{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px}
.tt-group>details>summary h3{flex:1 1 auto;display:inline}
.tt-count{font:.8rem var(--mono);color:var(--muted);font-variant-numeric:tabular-nums}
.tt article{border:0;border-left:3px solid var(--state,var(--line));border-radius:0 4px 4px 0;padding:6px 10px;margin-top:8px}
.tt article#now{background:color-mix(in srgb,var(--blue) 9%,transparent)}
.tt-head{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px}
.tt-head h3{font-size:.95rem}
.tt-head h3 small{font:600 .72rem var(--mono);color:var(--muted);margin-right:6px}
.tt-note{font:.75rem var(--mono);color:var(--muted)}
.tt-text{margin-top:4px}
.tt-why{color:var(--muted);font-size:.9rem}
.tt .tries{margin-top:6px}
.tt .tries>summary{font-size:.85rem;color:var(--muted)}
.box.now p+p{margin-top:4px}`;
