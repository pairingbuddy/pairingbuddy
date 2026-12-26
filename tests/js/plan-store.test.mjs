// Each plan lives in its own folder, under the main checkout's .pairingbuddy/plans/<id>/, so two plans never share a path,
// and a linked worktree reads the plan its unit runs from there (shared-node/plan-store.mjs, shared-node/plan-home.mjs).
// Live, 2026-12-17: every plan shared .pairingbuddy/plan/, so planning a second plan at the repo root, to run it in another
// worktree, cleaned or overwrote the first one's files.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { tickPlanBox } from "../../shared-node/plan-boxes.mjs";
import { mainCheckoutFrom, pickPlanHome, sessionCheckout } from "../../shared-node/plan-home.mjs";
import { choosePlan, createPlan, homesOf, LEGACY_PLAN_DIR, listPlans, planFileOf, planMdRef, planSlug, uniquePlanId } from "../../shared-node/plan-store.mjs";

const tempDir = () => realpathSync(mkdtempSync(join(tmpdir(), "plan-store-")));

describe("a plan's id", () => {
  test("is a slug of its title", () => {
    assert.equal(planSlug("Checkout: Pay & Receipt!"), "checkout-pay-receipt");
  });

  test("is cut to a short slug and never empty", () => {
    assert.equal(planSlug("a".repeat(80)).length, 40);
    assert.equal(planSlug("¿¡!"), "plan");
  });

  test("is made unique against the ids taken", () => {
    assert.equal(uniquePlanId("Checkout", []), "checkout");
    assert.equal(uniquePlanId("Checkout", ["checkout", "checkout-2"]), "checkout-3");
  });
});

describe("where a plan is read", () => {
  test("a linked worktree's main checkout comes from its .git file and the common dir", () => {
    assert.equal(mainCheckoutFrom({ root: "/w/main/worktrees/a", dotGit: "gitdir: /w/main/.git/worktrees/a\n", commondir: "../..\n" }), "/w/main");
    assert.equal(mainCheckoutFrom({ root: "/w/main/worktrees/a", dotGit: "gitdir: ../../.git/worktrees/a", commondir: "../.." }), "/w/main");
  });

  test("the main checkout is its own; a bare common dir has none", () => {
    assert.equal(mainCheckoutFrom({ root: "/w/main", dotGit: null, commondir: null }), "/w/main");
    assert.equal(mainCheckoutFrom({ root: "/w/a", dotGit: "gitdir: /w/repo.git/worktrees/a", commondir: "../.." }), null);
  });

  test("the checkout's own copy first, else the main checkout's", () => {
    assert.equal(pickPlanHome({ root: "/w/a", main: "/w/main", here: true, there: true }), "/w/a");
    assert.equal(pickPlanHome({ root: "/w/a", main: "/w/main", here: false, there: true }), "/w/main");
    assert.equal(pickPlanHome({ root: "/w/a", main: "/w/main", here: false, there: false }), "/w/a");
    assert.equal(pickPlanHome({ root: "/w/a", main: null, here: false, there: false }), "/w/a");
  });

  test("a session is the checkout it is in now: the linked worktree at or above its cwd, else its root", async () => {
    const dotGits = { "/w/main/worktrees/b": "gitdir: /w/main/.git/worktrees/b\n", "/w/main/mod": "gitdir: /w/main/.git/modules/mod\n" };
    const dotGitAt = async (dir) => dotGits[dir] ?? null;
    assert.equal(await sessionCheckout({ cwd: "/w/main/worktrees/b/src", root: "/w/main", dotGitAt }), "/w/main/worktrees/b");
    assert.equal(await sessionCheckout({ cwd: "/w/main/src", root: "/w/main", dotGitAt }), "/w/main");
    assert.equal(await sessionCheckout({ cwd: "/w/main/mod/src", root: "/w/main", dotGitAt }), "/w/main", "a submodule is no worktree");
    assert.equal(await sessionCheckout({ cwd: "/elsewhere", root: "/w/main", dotGitAt }), "/w/main");
  });
});

describe("which plan a verb runs", () => {
  const plans = [
    { id: "checkout", title: "Checkout", plan: planMdRef("checkout") },
    { id: "search", title: "Search", plan: planMdRef("search") },
  ];

  test("a named id is that plan; a named file is that file", () => {
    assert.deepEqual(choosePlan({ arg: "search", plans, verb: "plan next" }), { plan: planMdRef("search"), id: "search" });
    assert.deepEqual(choosePlan({ arg: "docs/plans/old.md", plans, verb: "plan next" }), { plan: "docs/plans/old.md", id: null });
  });

  test("with none named, the open unit's plan", () => {
    assert.deepEqual(choosePlan({ arg: null, unitPlan: planMdRef("checkout"), plans, verb: "plan next" }), { plan: planMdRef("checkout"), id: "checkout" });
  });

  test("with none named and no unit, the one plan there is", () => {
    assert.deepEqual(choosePlan({ arg: null, plans: plans.slice(0, 1), verb: "plan next" }), { plan: planMdRef("checkout"), id: "checkout" });
  });

  test("with none named, no unit and several plans, no guess: each is listed with the verb that picks it", () => {
    const { refusal } = choosePlan({ arg: null, plans, verb: "plan next" });

    assert.match(refusal, /2 plans/);
    assert.match(refusal, /checkout \(Checkout\)/);
    assert.match(refusal, /pb plan next search/);
  });

  test("with no plan at all, it says how to make one", () => {
    assert.match(choosePlan({ arg: null, plans: [], verb: "plan next" }).refusal, /\/pairingbuddy:plan/);
  });
});

describe("the plan store", () => {
  test("two plans with the same title get two folders, and neither overwrites the other", () => {
    const root = tempDir();

    const first = createPlan(root, "Checkout");
    writeFileSync(join(root, first.plan), "# first\n");
    const second = createPlan(root, "Checkout");

    assert.deepEqual([first.id, second.id], ["checkout", "checkout-2"]);
    assert.equal(readFileSync(join(root, first.plan), "utf8"), "# first\n");
    assert.deepEqual(listPlans(root).map(({ id }) => id), ["checkout", "checkout-2"]);
    assert.equal(JSON.parse(readFileSync(join(root, ".pairingbuddy", "plans", "checkout-2", "plan-config.json"), "utf8")).output_path, second.plan);
  });

  test("the old single .pairingbuddy/plan/ moves into a folder of its own on first read, its plan file read in place", () => {
    const root = tempDir();
    const legacy = join(root, LEGACY_PLAN_DIR);
    mkdirSync(legacy, { recursive: true });
    writeFileSync(join(legacy, "plan-config.json"), JSON.stringify({ plan_name: "Old Shop", output_path: "docs/plans/shop.md" }));
    writeFileSync(join(legacy, "plan-requirements.json"), "{}");

    const plans = listPlans(root);

    assert.deepEqual(plans, [{ id: "old-shop", title: "Old Shop", plan: "docs/plans/shop.md" }]);
    assert.equal(existsSync(legacy), false, "the old folder is gone");
    assert.deepEqual(readdirSync(join(root, ".pairingbuddy", "plans", "old-shop")).sort(), ["plan-config.json", "plan-requirements.json", "plan.json"]);
    assert.deepEqual(listPlans(root).map(({ id }) => id), ["old-shop"], "a second read moves nothing");
  });

  test("a linked worktree reads and lists the main checkout's plans", () => {
    const main = tempDir();
    const made = createPlan(main, "Search");
    writeFileSync(join(main, made.plan), "# search\n");
    const linked = linkedWorktree(main, "a");

    assert.equal(planFileOf(linked, made.plan), join(main, made.plan));
    assert.deepEqual(listPlans(linked).map(({ id }) => id), ["search"]);
    assert.equal(createPlan(linked, "Search").dir, join(main, ".pairingbuddy", "plans", "search-2"), "a plan made in a worktree lands in the main checkout's store");
  });
});

describe("where a persistent .pairingbuddy file is read", () => {
  test("a linked worktree with none of its own has the main checkout's as its home; one with its own keeps it", () => {
    const main = tempDir();
    mkdirSync(join(main, ".pairingbuddy"));
    for (const file of ["test-config.json", "git-config.json"]) writeFileSync(join(main, ".pairingbuddy", file), "{}\n");
    const linked = linkedWorktree(main, "a");
    mkdirSync(join(linked, ".pairingbuddy"));
    writeFileSync(join(linked, ".pairingbuddy", "git-config.json"), "{}\n");

    // The human's guidance is the main checkout's even before it has one, so the answers kept there outlive the worktree.
    assert.deepEqual(homesOf(linked), { "test-config.json": join(main, ".pairingbuddy", "test-config.json"), "human-guidance.json": join(main, ".pairingbuddy", "human-guidance.json") });
    assert.deepEqual(homesOf(main), {});
  });
});

// A fake linked worktree of main at main/worktrees/<name>: its .git file and the commondir git writes.
function linkedWorktree(main, name) {
  const linked = join(main, "worktrees", name);
  mkdirSync(join(main, ".git", "worktrees", name), { recursive: true });
  mkdirSync(linked, { recursive: true });
  writeFileSync(join(linked, ".git"), `gitdir: ${join(main, ".git", "worktrees", name)}\n`);
  writeFileSync(join(main, ".git", "worktrees", name, "commondir"), "../..\n");
  return linked;
}

describe("ticking from a worktree", () => {
  test("ticks the box in the main checkout's copy of its own plan, and leaves the other plan alone", () => {
    const main = tempDir();
    const ours = createPlan(main, "Search");
    const theirs = createPlan(main, "Checkout");
    const text = "# Plan\n\n- [ ] **Task 1: Search**\n";
    writeFileSync(join(main, ours.plan), text);
    writeFileSync(join(main, theirs.plan), text);

    assert.equal(tickPlanBox(linkedWorktree(main, "a"), { path: ours.plan, title: "Task 1: Search" }), true);

    assert.match(readFileSync(join(main, ours.plan), "utf8"), /- \[x\] \*\*Task 1: Search\*\*/);
    assert.equal(readFileSync(join(main, theirs.plan), "utf8"), text, "the other plan is not ticked");
  });
});
