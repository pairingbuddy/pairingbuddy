// Progress rule 3 (ARCHITECTURE.md): a block only a human line lifts is a precondition fact. Under auto, a publish the leak
// check refused waits on the human's one line (pb human leak allow all, or leak refuse): no route picks the unit again
// while that refusal stands on the same inputs, so pb never goes round park, settle and publish on it. Once the human
// answers, the same draft goes out; nothing is drafted again.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { parkedRoute, parkedWait } from "../../shared-node/parked-view.mjs";
import { parkedContext } from "../../shared-node/parked.mjs";
import { doorItems } from "../../shared-node/human-door.mjs";
import { humanWaitOf } from "../../shared-node/human-wait.mjs";
import { CLEAN_BODY, REFUSED, evalGate } from "./publish-fixture.mjs";
import { makeRepo, pb } from "./cli-repo-fixture.mjs";
import { publishableUnit, publishUnit, statusAction } from "./publishable-unit-fixture.mjs";

const AUTO = { mode: "auto", source: "permission_mode" };
const HEAD = "a".repeat(40);
const GREEN = { tasks: [{ title: "Task A", headSha: HEAD, fullSuite: { passed: true, head: HEAD } }] };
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

// The pending hits are the fact, not the refusal pb kept: a session that started its stage again (the kept refusal gone)
// still waits on the human's one line, and /pb-questions still offers it.
test("a leak hit not allowed yet waits on the human's line even once the kept refusal is gone", () => {
  const unit = publishableUnit({ mode: "auto", approval: "none", coordination: null, body: LEAKY_BODY, tasks: [{ lenses: { "safety-net": { lenses: ["bugs"], findings: 0 } } }] });
  assert.equal(evalGate(unit.repo).result, "auto-pass");
  publishUnit(unit);
  rmSync(join(unit.repo.dir, ".pairingbuddy", "run", "human-wait.json"), { force: true });

  const action = statusAction(unit.repo);

  assert.doesNotMatch(action, /unit park|unit switch|publish/i, action);
  assert.match(action, /Allow all/, action);
});

test("the human's refuse answers the hits: the run no longer waits on their line, and the session takes them out", () => {
  const unit = publishableUnit({ mode: "auto", approval: "none", coordination: null, body: LEAKY_BODY, tasks: [{ lenses: { "safety-net": { lenses: ["bugs"], findings: 0 } } }] });
  assert.equal(evalGate(unit.repo).result, "auto-pass");
  publishUnit(unit);

  const refused = pb(unit.repo, "human", "leak", "refuse");
  rmSync(join(unit.repo.dir, ".pairingbuddy", "run", "human-wait.json"), { force: true });
  const action = statusAction(unit.repo);

  assert.equal(refused.code, 0, refused.stderr);
  assert.doesNotMatch(action, /Allow all|leak allow/, action);
});

const HIT = { n: 1, kind: "phone", where: "the pull request body", shown: "+46…01", fingerprint: "f".repeat(64) };

test("pending hits offer the leak decision in /pb-questions with no kept refusal, and allowed ones offer nothing", () => {
  const asked = doorItems({ refusal: humanWaitOf({ findings: [HIT], allowed: [] }) }).map(({ kind, choices }) => `${kind}: ${choices.map(({ label }) => label).join("/")}`);

  assert.deepEqual(asked, ["leak: Allow all", "leak: Refuse"]);
  assert.deepEqual(doorItems({ refusal: humanWaitOf({ findings: [HIT], allowed: [{ ...HIT, at: "2026-12-28T10:00:00.000Z" }] }) }), []);
});

// Rule 0: a leak decision gates publishing only. A code run open on the unit's accepted rework goes on while the hits
// wait, and the publish asks again when it comes round.
test("leak hits not allowed hold only the publish: a code run open on the unit goes on", () => {
  const repo = makeRepo();
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "leak-findings.json"), JSON.stringify([HIT]));

  const action = statusAction(repo);

  assert.doesNotMatch(action, /a line only the human types|leak allow/, action);
});

test("a parked unit with leak hits not allowed is not settled, even with no kept refusal in its run", () => {
  const entry = { id: "001-widget", unit: "Widget", kind: "decision", held: true, head: HEAD, offered: [] };
  const ledger = { policy: AUTO, stop: null, needsHuman: null };
  const repo = makeRepo({ openTask: false });
  const run = join(repo.dir, ".pairingbuddy", "parked", entry.id, ".pairingbuddy", "run");
  mkdirSync(join(run, "task"), { recursive: true });
  writeFileSync(join(repo.dir, ".pairingbuddy", "parked", entry.id, "parked.json"), JSON.stringify(entry));
  writeFileSync(join(run, "unit.json"), JSON.stringify({ unit: "Widget", ...GREEN }));
  writeFileSync(join(run, "task", "ledger.json"), JSON.stringify(ledger));
  writeFileSync(join(run, "leak-findings.json"), JSON.stringify([HIT]));

  const context = parkedContext(repo.dir, entry, { auto: true });

  assert.equal(parkedRoute(entry, ledger, context), null, "no route takes it up while the hits stand");
  assert.match(parkedWait(entry, ledger, context).what, /a line only you type/);
});

// Gap B: a unit whose only block is the unpublished unit it stacks on waits on that unit, not on the human: no answer of
// theirs moves it, and pb takes it up on its own once the base is published (parent-published).
test("a held unit stacked on an unpublished unit waits on that unit, not on the human", () => {
  const entry = { id: "005-orders", unit: "Orders", kind: "aside", stackedOn: { unit: "Widget", branch: "widget", local: true }, hold: { reason: "the human wants to see Widget first", at: "2026-12-28T10:00:00.000Z", why: null } };

  assert.equal(parkedRoute(entry, null, { waitsOn: "Widget" })?.route, "waits-on-root");
  assert.equal(parkedWait(entry, null, { waitsOn: "Widget" }), null, "not asked");
  assert.equal(parkedWait(entry, null, {})?.options[0], "Go on", "a hold with no unpublished base is still the human's");
});
