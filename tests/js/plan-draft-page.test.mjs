// The planning draft page: at each planning step that asks the human something, pb shows the whole draft so far as one
// readable page (pb plan draft), in the one look of every pb page, so the human talks it through with it in front of them.
// "Open the files" opened raw JSON before. Synthetic fixtures only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { renderPlanDraftPage } from "../../shared-node/plan-draft-page.mjs";
import { PAGE_CSS } from "../../shared-node/page-design.mjs";
import { makeRepo, pb } from "./cli-repo-fixture.mjs";

const CONFIG = { plan_name: "Add widget", output_path: ".pairingbuddy/plans/add-widget/plan.md", existing_docs: [] };
const REQUIREMENTS = {
  summary: "Shoppers add a widget to their cart.",
  requirements: [
    { id: "R1", description: "A shopper adds one widget from the catalogue", priority: "must", source: "stated" },
    { id: "R2", description: "The cart shows the widget count", priority: "should", source: "inferred" },
  ],
  constraints: ["No new database"],
  unknowns: [{ id: "U1", description: "Does the cart cap quantities?", suggested_action: "ask_stakeholder" }],
};
const ARCHITECTURE = {
  existing_docs_analyzed: [], docs_created: [], docs_updated: [],
  architectural_context: "The cart service owns line items.",
  key_decisions: [{ decision: "Keep the cart in the session", rationale: "No new store needed" }],
  affected_components: ["cart service", "catalogue page"],
};
const TRACERS = {
  tracer_bullets: [
    { id: "TB1", name: "Cart", goal: "One widget reaches the cart", demo: "Click Add and see the cart count go to 1", entry_point: "the catalogue page", verification: "Add a widget and open the cart", depends_on: [], tasks_summary: ["Add button", "Cart count"], includes_spike: false },
  ],
};
const PLAN_MD = ["# Add widget", "", "## Tasks", "", "### TB1: Cart", "", "#### PR: Cart count", "", "- [ ] **Show the cart count**", "  Type: new_feature", "  The header shows how many widgets the cart holds.", ""].join("\n");

// Raw JSON on a page: a quoted key, or an object opening on a quote.
const looksLikeJson = (html) => /"[a-z_]+":|\{"/.test(html);

test("the page shows each planning step's content in the one look, newest step first and marked", () => {
  const html = renderPlanDraftPage({ config: CONFIG, requirements: REQUIREMENTS, architecture: ARCHITECTURE, tracerBullets: TRACERS, planText: PLAN_MD });

  assert.ok(html.includes(PAGE_CSS), "the one look of every pb page");
  assert.ok(html.includes("<h1>Add widget</h1>"));
  for (const words of ["Shoppers add a widget to their cart.", "A shopper adds one widget from the catalogue", "No new database", "Does the cart cap quantities?",
    "The cart service owns line items.", "Keep the cart in the session", "No new store needed", "cart service",
    "TB1: Cart", "Click Add and see the cart count go to 1", "the catalogue page", "Add a widget and open the cart", "Add button",
    "Show the cart count", "The header shows how many widgets the cart holds."]) {
    assert.ok(html.includes(words), `the page shows: ${words}`);
  }
  const at = (title) => html.indexOf(`<h2>${title}`);
  assert.ok(at("Tasks") < at("Tracer bullets") && at("Tracer bullets") < at("Architecture") && at("Architecture") < at("Requirements"), "newest step first");
  assert.match(html, /<section class="box is-waiting newest"><h2>Tasks/, "the newest step is marked");
  assert.ok(!looksLikeJson(html), "never raw JSON");
});

test("with only the requirements written, they are the newest step and the steps to come are named", () => {
  const html = renderPlanDraftPage({ config: CONFIG, requirements: REQUIREMENTS });

  assert.match(html, /<section class="box is-waiting newest"><h2>Requirements/);
  assert.match(html, /Still to come: Architecture · Tracer bullets · Tasks/);
  assert.ok(html.indexOf("<h3>Must</h3>") > 0 && html.indexOf("<h3>Must</h3>") < html.indexOf("<h3>Should</h3>"), "requirements grouped by priority, must first");
});

test("pb plan draft writes the plan's draft page from its state files and opens no raw JSON", () => {
  const repo = makeRepo({ openTask: false });
  const created = pb(repo, "plan", "new", "Add widget");
  assert.equal(created.code, 0, created.stderr);
  const { id } = JSON.parse(created.stdout);
  const dir = join(repo.dir, ".pairingbuddy", "plans", id);
  writeFileSync(join(dir, "plan-requirements.json"), JSON.stringify(REQUIREMENTS));
  writeFileSync(join(dir, "plan-tracer-bullets.json"), JSON.stringify(TRACERS));

  const result = pb(repo, "plan", "draft", id, "--no-open");

  assert.equal(result.code, 0, result.stderr);
  const out = JSON.parse(result.stdout);
  assert.equal(out.page, join(dir, "draft.html"));
  assert.deepEqual(out.steps, ["requirements", "tracerBullets"]);
  assert.equal(out.opened, false);
  assert.ok(existsSync(out.page));
  const html = readFileSync(out.page, "utf8");
  assert.ok(html.includes("A shopper adds one widget from the catalogue") && html.includes("Click Add and see the cart count go to 1"));
  assert.ok(!looksLikeJson(html), "never raw JSON");
});

// Each refresh opened a new tab: the browser opens the page the first time only, and the open page reloads itself.
test("the page reloads itself where the reader is, so a refresh needs no new tab", () => {
  const html = renderPlanDraftPage({ config: CONFIG, requirements: REQUIREMENTS });

  assert.match(html, /location\.reload\(\)/);
  assert.match(html, /scrollTo/, "the reload keeps the reader's place");
});

test("pb plan draft opens the page only the first time it writes it", () => {
  const repo = makeRepo({ openTask: false });
  const { id } = JSON.parse(pb(repo, "plan", "new", "Add widget").stdout);

  const first = JSON.parse(pb(repo, "plan", "draft", id, "--no-open").stdout);
  const again = JSON.parse(pb(repo, "plan", "draft", id).stdout);

  assert.equal(first.first, true);
  assert.deepEqual([again.first, again.opened], [false, false], "a refresh leaves the open page to reload itself");
});
