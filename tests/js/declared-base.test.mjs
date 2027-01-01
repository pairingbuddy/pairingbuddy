// A stacked unit names the unit it stacks on, never a branch (ARCHITECTURE.md, Progress rules 1 and 2): withDeclaredBase
// reads that unit's branch from the plan now, so a stored base that went stale never decides where the unit stands.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { withDeclaredBase } from "../../shared-node/next-unit.mjs";

const PLAN = "plan.md";
const WIDGET_PR = "https://github.com/example/repo/pull/7";
const WIDGET_V2_PR = "https://github.com/example/repo/pull/8";
const unitHeading = (name, lines) => [`### ${name}`, ...lines, "", `- [ ] **${name} task**`, ""];

// A folder holding only the plan: orders depends on widget, which depends on store; each unit's lines under its heading.
function planDir(t, { store = [], widget = [] } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pb-declared-base-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".pairingbuddy"), { recursive: true });
  const text = ["# Plan", "", ...unitHeading("store", store), ...unitHeading("widget", ["", "Depends on: store", ...widget]), ...unitHeading("orders", ["", "Depends on: widget"])];
  writeFileSync(join(root, PLAN), text.join("\n"));
  return root;
}

const orders = { unit: "orders", plan: PLAN, branch: "orders", base: "widget", baseSha: "a".repeat(40), planBase: "main", tasks: [], stackedOn: { unit: "widget", pr: WIDGET_PR, branch: "widget" } };

describe("withDeclaredBase", () => {
  test("widget built again on widget-v2: orders' base is widget-v2, with its pull request", (t) => {
    const root = planDir(t, { widget: [`PR: ${WIDGET_V2_PR} branch: widget-v2`] });

    const unit = withDeclaredBase(root, orders);

    assert.deepEqual([unit.base, unit.baseSha, unit.stackedOn], ["widget-v2", orders.baseSha, { unit: "widget", pr: WIDGET_V2_PR, branch: "widget-v2" }], "baseSha stays where orders left the old base");
  });

  test("widget still on its branch: the unit as it is", (t) => {
    const root = planDir(t, { widget: [`PR: ${WIDGET_PR} branch: widget`] });

    assert.equal(withDeclaredBase(root, orders), orders);
  });

  test("widget dropped, with no replacement: the next declared unit's branch", (t) => {
    const root = planDir(t, { store: ["PR: https://github.com/example/repo/pull/6 branch: store"] });

    assert.deepEqual(withDeclaredBase(root, orders).stackedOn, { unit: "store", pr: "https://github.com/example/repo/pull/6", branch: "store" });
  });

  test("no declared unit has a branch: the plan base, stacked on nothing", (t) => {
    const root = planDir(t);

    const { stackedOn, base } = withDeclaredBase(root, orders);

    assert.deepEqual([stackedOn, base], [undefined, "main"]);
  });

  test("a PR: line naming no branch says nothing of it: the unit as it is", (t) => {
    const root = planDir(t, { widget: [`PR: ${WIDGET_PR}`] });

    assert.equal(withDeclaredBase(root, orders), orders);
  });

  // Live: a restack onto another unit's follow-up recorded that unit as the base, and pb then moved the unit back.
  test("a recorded base the plan does not declare gives way to the declared one: orders stands on widget", (t) => {
    const root = planDir(t, { widget: [`PR: ${WIDGET_PR} branch: widget`] });
    const restacked = { ...orders, base: "store", stackedOn: { unit: "store", branch: "store", local: true } };

    const { base, stackedOn } = withDeclaredBase(root, restacked);

    assert.deepEqual([base, stackedOn], ["widget", { unit: "widget", pr: WIDGET_PR, branch: "widget" }]);
  });

  test("a unit on no stack, or a fix of a pull request, is read as it is", (t) => {
    const root = planDir(t, { widget: [`PR: ${WIDGET_V2_PR} branch: widget-v2`] });
    const { stackedOn: _none, ...unstacked } = orders;

    assert.equal(withDeclaredBase(root, unstacked), unstacked);
    assert.equal(withDeclaredBase(root, { ...orders, fixOf: WIDGET_PR }).base, "widget");
  });
});
