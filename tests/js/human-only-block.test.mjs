// Progress rule 3 (ARCHITECTURE.md): a block only a human line lifts is a precondition fact. Under auto, a publish the leak
// check refused waits on the human's one line (pb human leak allow all, or leak refuse): no route picks the unit again
// while that refusal stands on the same inputs, so pb never goes round park, settle and publish on it. Once the human
// answers, the same draft goes out; nothing is drafted again.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parkedRoute, parkedWait } from "../../shared-node/parked-view.mjs";
import { CLEAN_BODY, REFUSED, evalGate } from "./publish-fixture.mjs";
import { pb } from "./cli-repo-fixture.mjs";
import { publishableUnit, publishUnit, statusAction } from "./publishable-unit-fixture.mjs";

const AUTO = { mode: "auto", source: "permission_mode" };
const HEAD = "a".repeat(40);
const GREEN = { tasks: [{ title: "Task A", headSha: HEAD }] };
// A widget's draft whose body carries a phone number the leak check stops.
const LEAKY_BODY = `${CLEAN_BODY}\nCall +46 70 000 00 01 about the widget orders.\n`;

test("a unit set aside on a publish refusal only the human's line lifts is not pb's to settle: it waits on that line", () => {
  const entry = { id: "001-widget", unit: "Widget", kind: "decision", held: true, head: HEAD, offered: [] };
  const refusal = { verb: "publish", message: "not published: 1. phone +46… in the pull request body", lines: ["pb human leak allow all", "pb human leak refuse"], at: "2026-12-28T10:00:00.000Z" };
  const ledger = { policy: AUTO, stop: null, needsHuman: null };

  assert.equal(parkedRoute(entry, ledger, { auto: true, unit: GREEN, refusal }), null, "no route takes it up while the line stands");
  assert.match(parkedWait(entry, ledger, { auto: true, unit: GREEN, refusal }).what, /a line only you type/);
});

test("under auto, the open unit refused at publish by the leak check waits on the human's line, never a park and switch cycle", () => {
  const unit = publishableUnit({ mode: "auto", approval: "none", coordination: null, body: LEAKY_BODY, tasks: [{ lenses: { "safety-net": { lenses: ["bugs"], findings: 0 } } }] });
  assert.equal(evalGate(unit.repo).result, "auto-pass");
  const refused = publishUnit(unit).result;
  assert.equal(refused.code, REFUSED, refused.stdout);

  const action = statusAction(unit.repo);

  assert.doesNotMatch(action, /unit park|unit switch|publish/i, action);
  assert.match(action, /leak allow all|Allow all/, action);
});

test("once the human allows the hits, pb names publish again and the same draft goes out, never drafted anew", () => {
  const unit = publishableUnit({ mode: "auto", approval: "none", coordination: null, body: LEAKY_BODY, tasks: [{ lenses: { "safety-net": { lenses: ["bugs"], findings: 0 } } }] });
  assert.equal(evalGate(unit.repo).result, "auto-pass");
  publishUnit(unit);
  const draft = readFileSync(join(unit.repo.dir, ".pairingbuddy", "run", "pr-body.md"), "utf8");

  const allowed = pb(unit.repo, "human", "leak", "allow", "all");
  const action = statusAction(unit.repo);
  const { result } = publishUnit(unit);

  assert.equal(allowed.code, 0, allowed.stderr);
  assert.match(action, /pb\.mjs publish\b/, action);
  assert.equal(result.code, 0, result.stderr);
  assert.match(draft, /\+46 70 000 00 01/, "the draft the human allowed is the one that went out");
});
