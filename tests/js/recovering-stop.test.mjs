// Live (2027-01-01): under auto a stage's step failed ("a step came back with nothing usable"). pb status --action said
// nothing waits on the human and told the session to rework or run pb stage fail, which it was doing on its own, while the
// band said "✗ STOPPED" with "Tell the session what to change". Whether the run needs the human now has one answer, pb
// status --action's (nothingCanGoOn), and the views read that answer: run on its own, shared-node/auto-read.mjs prints it,
// and a stop it lets the session handle reads as recovering on every view.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { ROOT, env, makeRepo, pb } from "./cli-repo-fixture.mjs";
import { pbJson } from "./pb-json.mjs";
import { withAnsweredStop } from "../../shared-node/needs-you.mjs";
import { alertKind, alertLine } from "../../shared-node/glance.mjs";

const AUTO = { policy: { mode: "auto", source: "permission_mode" } };
const stopped = (code) => ({ ...AUTO, stage: { name: "code-scenarios", status: "active", runId: "wf_1", attempt: 1, startedAt: null }, stop: { code, reason: `${code}: the orders step`, seq: 1, why: "a step came back with nothing usable" } });
const printed = (repo) => spawnSync(process.execPath, [join(ROOT, "shared-node", "auto-read.mjs"), ROOT], { cwd: repo.dir, encoding: "utf8", env: env() }).stdout.trim();

test("run on its own, auto-read prints pb status --action's answer: a failed step under auto waits on nobody, the human's own stop on them", () => {
  for (const [code, holds] of [["step-failed", "false"], ["human-stopped", "true"]]) {
    const repo = makeRepo({ ledger: stopped(code) });
    assert.equal(printed(repo), holds, code);
    assert.equal(String(pbJson(pb(repo, "status", "--action", "--json").stdout).nothingCanGoOn), holds, `pb status --action gives the same answer for ${code}`);
  }
});

test("the views' ledger marks a stop the session handles as recovering, and one the human holds stays loud", () => {
  const ledger = { stop: { code: "step-failed", reason: "step-failed: the orders step", seq: 1 }, needsHuman: null };

  const recovering = withAnsweredStop(ledger, [], false);
  assert.equal(alertKind(recovering), undefined);
  assert.match(alertLine(recovering), /: recovering · the session goes on$/);
  assert.equal(withAnsweredStop(ledger, [], true), ledger);
  assert.equal(withAnsweredStop(ledger, []), ledger, "with no answer read, the stop stands as it is");
});
