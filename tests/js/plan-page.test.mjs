// Scenario plan-page: the pane's PLAN block shows a window of the plan; /pb-plan writes the whole tree as a page, with the
// same states the pane gives each tracer, unit and task, and opens it.
import { test } from "node:test";
import assert from "node:assert/strict";

import { parsePlan } from "../../shared-node/plan.mjs";
import { renderPlanPage } from "../../shared-node/plan-page.mjs";
import { PAGE_CSS, progressBar } from "../../shared-node/page-design.mjs";

// A plan of `tracers` tracers, each with two PR units of five tasks; the first `ticked` tasks are ticked.
function bigPlan(tracers, ticked) {
  const lines = ["# Big", "", "## Tasks", ""];
  let task = 0;
  for (let t = 1; t <= tracers; t++) {
    lines.push(`### T${t}: Tracer ${t}`, "");
    for (const part of ["a", "b"]) {
      lines.push(`#### PR: T${t}${part} Unit`, "");
      for (let i = 0; i < 5; i++) {
        task += 1;
        lines.push(`- [${task <= ticked ? "x" : " "}] Task ${task}: Do step ${task}`);
      }
      lines.push("");
    }
  }
  return lines.join("\n");
}

// The page's text, tags dropped, one line per tree row.
// The page's text, tags dropped, one line per tree row; the summary table at the top is the index, not the tree.
const treeOf = (html) => html.replace(/<div class="tablewrap"><table class="summary">[\s\S]*?<\/table><\/div>/, "");
const textOf = (html) => treeOf(html).replace(/<style[\s\S]*?<\/style>/, "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&");

test("the page holds every tracer, unit and task of a 150-task plan, in plan order, with its tick", () => {
  const plan = parsePlan(bigPlan(15, 100));

  const text = textOf(renderPlanPage({ plan, path: "docs/plans/big.md" }));

  for (let task = 1; task <= 150; task++) assert.ok(text.includes(`${task <= 100 ? "✓" : "○"} Task ${task}: Do step ${task}`), `task ${task} is on the page`);
  assert.ok(text.indexOf("T1: Tracer 1") < text.indexOf("T1a Unit") && text.indexOf("T1b Unit") < text.indexOf("T2: Tracer 2"), "tracers lead their units, in plan order");
  assert.ok(!text.includes("…"), "nothing is cut");
});

const STATES_PLAN = [
  "# Shop", "", "## Tasks", "",
  "### T1: Cart", "", "#### PR: Add", "", "PR: https://github.com/o/r/pull/7", "", "- [x] Task 1: Add an item", "",
  "#### PR: Pay", "", "Depends on: Add", "", "- [x] Task 2: Take payment", "- [ ] Task 3: Refund", "- [ ] Task 4: [HUMAN] Check it", "",
  "#### PR: Receipt", "", "- [ ] Task 5: [HUMAN] Approve the receipt", "",
].join("\n");
const OPEN_PAY = { unit: "Pay", branch: "feat/pay", base: "feat/add", commits: ["1".repeat(40), "2".repeat(40), "3".repeat(40), "4".repeat(40), "5".repeat(40), "6".repeat(40)] };

test("the page tells each unit and task as the pane does: states, PR links, the open unit's facts, ▸ and waiting", () => {
  const plan = parsePlan(STATES_PLAN);
  const html = renderPlanPage({ plan, states: ["published", "open", "open"], open: OPEN_PAY, building: "Task 3: Refund" });
  const text = textOf(html);

  assert.ok(text.includes("Add · published") && html.includes('<a href="https://github.com/o/r/pull/7">'), "a published unit with its PR link");
  assert.ok(text.includes("▸ Pay · now"), "the open unit, whose task runs now");
  assert.ok(text.includes("Receipt · to do"), "a unit pb has not opened has its work to do");
  for (const fact of ["based on Add", "branch feat/pay", "base feat/add", "6 commits"]) assert.ok(text.includes(fact), `the open unit's ${fact}`);
  assert.match(html, /<li class="building" id="now">▸ Task 3: Refund · now<\/li>/, "the task running now, which the page opens at");
  assert.match(html, /<li class="waiting">○ Task 4: \[HUMAN\] Check it · needs a person<\/li>/, "a [HUMAN] task the plan has not reached is lit and needs a person");
  assert.match(html, /<li class="waiting">○ Task 5: \[HUMAN\] Approve the receipt · needs a person<\/li>/, "every unticked [HUMAN] task reads alike, not just its unit's next");
  assert.ok(!text.includes("waits for you"), "no [HUMAN] task waits while the plan is on an agent task");
});

test("the [HUMAN] task the plan is stopped on waits for you; the ones after it still need a person", () => {
  const plan = parsePlan(STATES_PLAN.replace("- [ ] Task 3", "- [x] Task 3"));

  const html = renderPlanPage({ plan, states: ["published", "open", "open"], open: OPEN_PAY });

  assert.match(html, /<li class="waiting" id="now">◆ Task 4: \[HUMAN\] Check it · waits for you<\/li>/, "the plan's first unticked task is a [HUMAN] one");
  assert.match(html, /<li class="waiting">○ Task 5: \[HUMAN\] Approve the receipt · needs a person<\/li>/, "a later [HUMAN] task is not waited on yet");
});

test("while the publish run writes the open unit's pull request, the page says so, as the pane does", () => {
  const plan = parsePlan(STATES_PLAN.replace("- [ ] Task 3", "- [x] Task 3").replace("- [ ] Task 4", "- [x] Task 4"));

  const text = textOf(renderPlanPage({ plan, states: ["published", "unpublished", "open"], open: OPEN_PAY, publishing: true }));

  assert.ok(text.includes("Pay · writing the pull request"));
});

const DRILL_PLAN = [
  "# Shop", "", "## Tasks", "",
  "### T1: Cart", "", "**Goal:** A shopper fills a cart.", "", "**Verification:** `npm test` passes.", "",
  "#### PR: Add", "",
  "- [x] **Task 1: Add an item**", "",
  "  **Goal:** An item lands in the cart.", "",
  "  **Acceptance criteria:**", "  - The cart shows the item.", "  - The total grows.", "",
  "  **Files likely involved:** `cart.mjs`", "",
  "- [ ] **Task 2: Remove an item**", "",
  "  **Goal:** An item leaves the cart.", "",
  "### T2: Pay", "", "**Goal:** A shopper pays.", "",
  "#### PR: Charge", "",
  "- [ ] **Task 3: Charge the card**", "",
  "  **Goal:** The card is charged.", "",
].join("\n");

test("a task with a body is a row that opens to its explanation: Goal, criteria as a list, files", () => {
  const plan = parsePlan(DRILL_PLAN);

  const html = renderPlanPage({ plan });

  const task1 = html.slice(html.indexOf("Task 1: Add an item") - 200, html.indexOf("Task 2: Remove an item"));
  assert.match(task1, /<details[^>]*>\s*<summary>✓ Task 1: Add an item<\/summary>/, "the task's row is the summary of its own details");
  assert.ok(task1.includes("<strong>Goal:</strong> An item lands in the cart."), "its Goal, with the label in bold");
  assert.match(task1, /<ul>\s*<li>The cart shows the item\.<\/li>\s*<li>The total grows\.<\/li>\s*<\/ul>/, "its criteria as a list");
  assert.ok(task1.includes("<code>cart.mjs</code>"), "inline code");
});

test("a tracer opens to its Goal and Verification, then its units; a unit opens to its tasks", () => {
  const plan = parsePlan(DRILL_PLAN);

  const html = treeOf(renderPlanPage({ plan }));

  const t1 = html.slice(html.indexOf("T1: Cart") - 200, html.indexOf("T2: Pay"));
  assert.match(t1, /<details[^>]*>\s*<summary><h2>T1: Cart[^<]*<\/h2>/, "the tracer's title is the summary of its details");
  assert.ok(t1.includes("<strong>Goal:</strong> A shopper fills a cart.") && t1.includes("<strong>Verification:</strong> <code>npm test</code> passes."), "its Goal and Verification");
  assert.match(t1, /<details[^>]*>\s*<summary><h3>○ Add[^<]*<\/h3><\/summary>/, "each unit is a details of its own, under the tracer");
});

test("the page opens on the tracer and task being built; every other tracer and task starts folded, and units are always open", () => {
  const plan = parsePlan(DRILL_PLAN);

  const html = renderPlanPage({ plan, building: "Task 2: Remove an item" });

  const opened = [...html.matchAll(/<details( open)?>\s*<summary>(?:<h[23][^>]*>)?([^<]*)/g)].filter(([, open]) => open).map(([, , head]) => head.trim());
  assert.deepEqual(opened, ["T1: Cart · 1 of 2 done", "▸ Add · now", "▸ Task 2: Remove an item · now", "○ Charge"], "the focus's tracer and task, and every unit");
});

test("opening a future tracer shows its tasks at once: its units start open", () => {
  const plan = parsePlan(DRILL_PLAN);

  const html = renderPlanPage({ plan, building: "Task 2: Remove an item" });

  const t2 = html.slice(html.indexOf("T2: Pay"));
  assert.match(t2, /<details open>\s*<summary><h3>○ Charge[^<]*<\/h3><\/summary>/, "the future tracer's unit is open inside its folded tracer");
  assert.ok(t2.includes("Task 3: Charge the card"), "its task is listed");
});

test("a folded tracer still tells how far it is: its tasks done out of its tasks", () => {
  const plan = parsePlan(DRILL_PLAN);

  const html = renderPlanPage({ plan });

  assert.match(html, /<summary><h2>T1: Cart · 1 of 2 done<\/h2>/);
  assert.match(html, /<summary><h2>T2: Pay · 0 of 1 done<\/h2>/);
});

test("plan text never reaches the page as markup: tags in a body, a Goal or code are shown as text", () => {
  const plan = parsePlan(DRILL_PLAN.replace("An item leaves the cart.", '<img src=x onerror=alert(1)> **<b>bold</b>** `<i>`').replace("A shopper pays.", "<script>alert(1)</script>"));

  const html = renderPlanPage({ plan });

  assert.ok(!/<img|<b>|<i>|<script>alert/.test(html), "no tag from the plan");
  assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt; <strong>&lt;b&gt;bold&lt;/b&gt;</strong> <code>&lt;i&gt;</code>"), "shown as text, bold and code still read");
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), "a tracer's Goal too");
});

test("Expand all and Collapse all show only where script runs; without it the page still folds and opens by hand", () => {
  const html = renderPlanPage({ plan: parsePlan(DRILL_PLAN) });

  assert.match(html, /<p class="controls" hidden><button type="button" data-open="true">Expand all<\/button> <button type="button" data-open="false">Collapse all<\/button><\/p>/, "the controls start hidden");
  assert.match(html, /<script>[^<]*removeAttribute\("hidden"\)[^<]*<\/script>/, "the page's own script shows them");
});

test("the unit holding the task being built reads now, as the pane's does, even with no unit record", () => {
  const plan = parsePlan(DRILL_PLAN);

  const html = renderPlanPage({ plan, states: ["open", "open"], building: "Task 2: Remove an item" });

  assert.match(html, /<summary><h3 class="now">▸ Add · now<\/h3><\/summary>/, "the unit being built is never to do");
  assert.match(html, /<summary><h3>○ Charge · to do<\/h3><\/summary>/, "a unit with no task being built still has its work to do");
});

test("the open unit's commits sit in one folded row, newest first, each with its subject; a commit with no subject shows its hash", () => {
  const plan = parsePlan(STATES_PLAN);
  const subjects = { ["1".repeat(40)]: "feat: take <b>payment</b>", ["6".repeat(40)]: "fix: refund rounding" };

  const html = renderPlanPage({ plan, states: ["published", "open", "open"], open: OPEN_PAY, subjects });

  assert.ok(!/<li class="facts">commit /.test(html), "no bare commit row among the unit's facts");
  assert.match(html, /<details class="commits">\s*<summary>6 commits<\/summary>/, "one fold, folded, that counts them");
  const fold = html.slice(html.indexOf('<details class="commits">'), html.indexOf("</details>", html.indexOf('<details class="commits">')));
  const rows = [...fold.matchAll(/<li>([^<]*(?:<[^/][^>]*>[^<]*<\/[^>]+>[^<]*)*)<\/li>/g)].map(([, row]) => row);
  assert.deepEqual(rows, ["6666666 fix: refund rounding", "5555555", "4444444", "3333333", "2222222", "1111111 feat: take &lt;b&gt;payment&lt;/b&gt;"]);
});

test("when the unit record tells each task's last commit, the commits fold groups them under their task, newest task first", () => {
  const plan = parsePlan(STATES_PLAN);
  const sha = (digit) => digit.repeat(40);
  const open = { ...OPEN_PAY, tasks: [{ title: "Task 2: Take payment", headSha: sha("2") }, { title: "Task 3: Refund", headSha: sha("5") }] };

  const html = renderPlanPage({ plan, states: ["published", "open", "open"], open });

  const fold = html.slice(html.indexOf('<details class="commits">'), html.indexOf("</details>", html.indexOf('<details class="commits">')));
  const lines = fold.replace(/<[^>]+>/g, "\n").split("\n").map((line) => line.trim()).filter(Boolean);
  assert.deepEqual(lines, ["6 commits", "after the last finished task", "6666666", "Task 3: Refund", "5555555", "4444444", "3333333", "Task 2: Take payment", "2222222", "1111111"]);
});

test("the open unit lists the questions set aside for you, each with its task, and points to /pb-questions past the shown ones", () => {
  const plan = parsePlan(STATES_PLAN);
  const questions = [
    { gate: "G:task-end", task: "Task 2: Take payment", step: "a reviewer", ambiguity: "Refund <all> or part?" },
    ...Array.from({ length: 22 }, (_, i) => ({ gate: "G:task-end", task: "Task 2: Take payment", step: "a reviewer", ambiguity: `Doubt ${i}?` })),
  ];

  const html = renderPlanPage({ plan, states: ["published", "open", "open"], open: { ...OPEN_PAY, questions, questionsMore: 3 } });
  const text = textOf(html);

  assert.ok(text.includes("23 questions for you, asked before the pull request"), `the count is the listed questions only, got ${text}`);
  assert.ok(html.includes("Refund &lt;all&gt; or part? (Task 2: Take payment)"), "each question, escaped, with its task");
  assert.ok(text.includes("Doubt 18?") && !text.includes("Doubt 19?"), "the first 20 are shown");
  assert.ok(text.includes("+3 more on /pb-questions"), "the rest are named where they can be read");
});

test("a question recorded with its task's whole plan text names the task by title on the page", () => {
  const plan = parsePlan(STATES_PLAN);
  const questions = [{ gate: "G:unit", task: "Task 2: Take payment\n\n**Goal:** Money moves.", step: "a reviewer", ambiguity: "Refund?" }];

  const html = renderPlanPage({ plan, states: ["published", "open", "open"], open: { ...OPEN_PAY, questions } });

  assert.ok(html.includes("Refund? (Task 2: Take payment)"));
  assert.ok(!html.includes("Money moves."));
});

test("the-header-says-tracers-are-listed-in-run-order-with-the-ids-they-were-written-with", () => {
  const html = renderPlanPage({ plan: parsePlan(bigPlan(2, 0)), path: "docs/plans/big.md" });
  const header = html.slice(html.indexOf("<header>"), html.indexOf("</header>"));
  assert.match(header, /<p class="order-note">Tracer bullets are listed in the order they run; their numbers are the ids they got when the plan was written\.<\/p>/);
});

test("the plan page wears the shared look: the shared stylesheet inlined, the page in one main column", () => {
  const html = renderPlanPage({ plan: parsePlan(DRILL_PLAN) });
  assert.ok(html.includes(PAGE_CSS), "the shared stylesheet, inlined");
  assert.match(html, /<body>\s*<main>[\s\S]*<\/main>\s*<script>/, "one main column, the scripts after it");
});

test("the header shows how far the whole plan is as a bar", () => {
  const html = renderPlanPage({ plan: parsePlan(bigPlan(2, 7)), path: "docs/plans/big.md" });
  const header = html.slice(html.indexOf("<header>"), html.indexOf("</header>"));
  assert.ok(header.includes(progressBar(7, 20, "tasks")), header);
});

test("each tracer is a card that says its state, done, building, waiting for a person or to do, with its own bar", () => {
  const tracerOf = (html, name) => html.slice(html.lastIndexOf("<section", html.indexOf(`<h2>${name}`)), html.indexOf("</summary>", html.indexOf(`<h2>${name}`)));

  const building = renderPlanPage({ plan: parsePlan(DRILL_PLAN), building: "Task 2: Remove an item" });
  assert.match(tracerOf(building, "T1: Cart"), /^<section class="card tracer is-running"[^>]*>/);
  assert.ok(tracerOf(building, "T1: Cart").includes('<span class="pill is-running">● building</span>'));
  assert.ok(tracerOf(building, "T1: Cart").includes(progressBar(1, 2, "tasks")));
  assert.match(tracerOf(building, "T2: Pay"), /^<section class="card tracer is-todo"[^>]*>[\s\S]*<span class="pill is-todo">○ to do<\/span>/);

  const done = renderPlanPage({ plan: parsePlan(bigPlan(2, 10)) });
  assert.match(tracerOf(done, "T1: Tracer 1"), /^<section class="card tracer is-done"[^>]*>[\s\S]*<span class="pill is-done">✓ done<\/span>/);

  const waiting = renderPlanPage({ plan: parsePlan(STATES_PLAN.replace("- [ ] Task 3", "- [x] Task 3")), states: ["published", "open", "open"], open: OPEN_PAY });
  assert.match(tracerOf(waiting, "T1: Cart"), /^<section class="card tracer is-waiting"[^>]*>[\s\S]*<span class="pill is-waiting">▲ needs you<\/span>/);
});

// A task's Type: line is a fact about the task, not part of its explanation: it shows as a small pill beside the title.
test("a task's Type line is a pill beside its title and is not run into the body", () => {
  const plan = parsePlan(["# P", "", "## Tasks", "", "### T1: Cart", "", "- [ ] Task 1: Add an item", "  Type: new_feature", "  The cart shows the item and the total grows.", ""].join("\n"));

  const html = renderPlanPage({ plan });
  const row = html.slice(html.indexOf("Task 1: Add an item") - 200);

  assert.match(row, /<summary>[^<]*Task 1: Add an item <span class="pill type">new feature<\/span><\/summary>/, `the type is a pill in the row, got ${row.slice(0, 400)}`);
  assert.doesNotMatch(row, /Type:/, "the Type line is not repeated in the body");
  assert.ok(row.includes("<p>The cart shows the item and the total grows.</p>"), "the explanation stays");
});

// Like the verdict page: a summary table at the top, one row per tracer with its state pill and count, linked to its card.
test("the page opens with a summary table: each tracer's state and count, linked to its card", () => {
  const plan = parsePlan(bigPlan(3, 12));

  const html = renderPlanPage({ plan });
  const table = html.slice(html.indexOf('<table class="summary">'), html.indexOf("</table>"));
  const rows = [...table.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(([, row]) => row).filter((row) => row.includes("<td"));

  assert.ok(html.indexOf('<table class="summary">') < html.indexOf('class="card tracer'), "the table comes before the cards");
  assert.equal(rows.length, 3, "one row per tracer");
  assert.match(rows[0], /<a href="#tracer-1">T1: Tracer 1<\/a>[\s\S]*pill is-done[\s\S]*10 of 10/, `first tracer done, got ${rows[0]}`);
  assert.match(rows[1], /pill is-todo[\s\S]*2 of 10/, `second tracer partly done, got ${rows[1]}`);
  assert.match(html, /<section class="card tracer is-done" id="tracer-1">/, "the card has the id the row links to");
});

// Live, 2026-12-16: the open unit's task (Mend 2, from a review of PR 159) was in no plan unit's tasks, and nothing on the pane
// or the page said what ran. The page reads the same rule as the pane (plan-now.mjs planNow), so the two never disagree.
const LIVE_PLAN = [
  "# Plan", "", "## Tasks", "",
  "### T11w: Worktrees by default", "", "#### PR: T11w Worktrees by default", "", "PR: https://github.com/o/r/pull/159 branch: feat/worktrees-by-default", "",
  "- [x] Task 115a: worktree_root", "",
  "### T8: Planning", "", "#### PR: T8a Requirements and architecture stages", "",
  "- [x] Task 116: brainstorming skill", "- [ ] Rework 1 in T8a Requirements and architecture stages: What should change", "",
  "#### PR: T8b Tracers and sequence stages", "", "- [ ] Task 120: tracers stage", "",
].join("\n");
const MEND_2 = "Mend 2 in feat/worktrees-by-default: resolve the conflicts the merge left at 137346b";

test("the page marks the task running now and the parked unit waiting for you with the pane's marks, and says what runs", () => {
  const plan = parsePlan(LIVE_PLAN);
  const live = { plan, states: ["published", "hand-ticked", "open"], open: { branch: "feat/worktrees-by-default", tasks: [] }, openPr: "https://github.com/o/r/pull/159", building: MEND_2, waiting: ["T8a Requirements and architecture stages"] };

  const html = renderPlanPage(live);

  assert.match(html, new RegExp(`<li class="building" id="now">▸ ${MEND_2} · now</li>`), "the run's task, under its plan unit, which the page opens at");
  assert.match(html, /<summary><h3 class="now">▸ T11w Worktrees by default · now<\/h3><\/summary>/, "its unit runs now");
  assert.match(html, /<summary><h3 class="waits">◆ T8a Requirements and architecture stages · waits for you<\/h3><\/summary>/, "the parked unit waits for you");
  assert.match(html, /<li class="unticked">○ Rework 1 in T8a/, "its unticked task is queued, not now");
  assert.match(html, /<a href="#now">now: Mend 2 in feat\/worktrees-by-default<\/a>/, "the header says what runs now");

  const idle = renderPlanPage({ ...live, building: undefined, open: undefined, openPr: undefined });
  assert.match(idle, /<a href="#now">nothing running · next: Task 120<\/a>/, "with nothing running, the header says so and names the next task");

  const capped = renderPlanPage({ ...live, building: undefined, open: undefined, openPr: undefined, cap: { count: 3, cap: 3 } });
  assert.match(capped, /nothing running · no new unit: 3 unfinished, cap 3/, "while the cap holds new work, the header says why no new unit opens");
});
