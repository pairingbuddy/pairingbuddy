// The plan store over the real CLI: pb plan new and pb plan list, pb plan next with no plan named, and two worktrees each
// opening a unit of their own plan, planned at the repo root (shared-node/plan-store.mjs).
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { execFileSync } from "./pb-in-process.mjs";
import { env, makeRepo, pb, pbWithEnv } from "./cli-repo-fixture.mjs";
import { installGhShim } from "./gh-shim-fixture.mjs";

const git = (cwd, ...args) => execFileSync("git", args, { cwd, env: env(), encoding: "utf8" }).trim();
const json = (result) => {
  assert.equal(result.code, 0, `${result.stderr}\n${result.stdout}`);
  return JSON.parse(result.stdout);
};
const planText = (unit, task) => ["## Tasks", "", "### Tracer 1: Skeleton", "", `#### PR: ${unit}`, "", `- [ ] **${task}**`, ""].join("\n");

describe("the plan store over the CLI", () => {
  test("pb plan new gives each plan a folder of its own, and pb plan list names them all", () => {
    const repo = makeRepo({ openTask: false });

    const first = json(pb(repo, "plan", "new", "Checkout"));
    const second = json(pb(repo, "plan", "new", "Checkout"));

    assert.deepEqual([first.id, second.id], ["checkout", "checkout-2"]);
    assert.equal(first.plan, ".pairingbuddy/plans/checkout/plan.md");
    assert.ok(existsSync(join(repo.dir, ".pairingbuddy", "plans", "checkout-2", "plan-config.json")));
    assert.deepEqual(json(pb(repo, "plan", "list")).plans.map(({ id, title }) => `${id}:${title}`), ["checkout:Checkout", "checkout-2:Checkout"]);
  });

  test("pb plan next with no plan named and two plans refuses, naming each with the verb that picks it", () => {
    const repo = makeRepo({ openTask: false });
    for (const title of ["Checkout", "Search"]) {
      const { plan } = json(pb(repo, "plan", "new", title));
      writeFileSync(join(repo.dir, plan), planText(title, `Task 1: ${title}`));
    }

    const result = pb(repo, "plan", "next", "--dry-run");

    assert.equal(result.code, 1, result.stdout);
    assert.match(result.stderr, /2 plans exist/);
    assert.match(result.stderr, /pb plan next checkout or pb plan next search/);
    assert.equal(json(pb(repo, "plan", "next", "search", "--dry-run")).next.title, "Task 1: Search");
  });

  // Planned at the root, run in two worktrees at once: each unit records its own plan, and pb plan next there names it.
  test("two worktrees each open a unit of their own plan, planned at the repo root", () => {
    const repo = makeRepo({ openTask: false, remote: true });
    for (const title of ["Checkout", "Search"]) {
      const { plan } = json(pb(repo, "plan", "new", title));
      writeFileSync(join(repo.dir, plan), planText(title, `Task 1: ${title}`));
    }
    const shim = installGhShim().env();
    const opened = ["checkout", "search"].map((id) => {
      const dir = join(repo.dir, "..", `wt-${id}`);
      git(repo.dir, "worktree", "add", "-q", "--detach", dir, "main");
      mkdirSync(join(dir, ".pairingbuddy"), { recursive: true });
      copyFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"), join(dir, ".pairingbuddy", "test-config.json"));
      json(pbWithEnv({ dir }, { PAIRINGBUDDY_GATE_POLICY: undefined, ...shim }, "unit", "open", "--type", "feat", "--slug", id, "--plan", id));
      return { id, dir };
    });

    for (const { id, dir } of opened) {
      const unit = JSON.parse(readFileSync(join(dir, ".pairingbuddy", "run", "unit.json"), "utf8"));
      assert.equal(unit.planId, id);
      assert.equal(unit.plan, `.pairingbuddy/plans/${id}/plan.md`);
      const next = json(pbWithEnv({ dir }, {}, "plan", "next", "--dry-run"));
      assert.equal(next.next.title, `Task 1: ${id === "checkout" ? "Checkout" : "Search"}`, "the worktree's own unit names its plan");
    }
  });
});
