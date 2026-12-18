// The CLI side of an answered stop (shared-node/needs-you.mjs stopStanding): a question the session asks while a stop that
// asks the human stands is linked to it, and once every one of them is answered, the next pb status --action takes the
// next step itself: it passes the answers on as guidance and clears the stop as pb stage fail would, so the session does
// not have to work out what to do with them.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { makeRepo, pb } from "./cli-repo-fixture.mjs";
import { pbJson } from "./pb-json.mjs";

const unitPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "unit.json");
const unitOf = (repo) => JSON.parse(readFileSync(unitPath(repo), "utf8"));
const openUnit = (repo, questions = []) => writeFileSync(unitPath(repo), JSON.stringify({ unit: "TB1", plan: "docs/plan.md", tasks: [], commits: [], questions }));
const STOP = { code: "tests-not-built", reason: "tests-not-built: the task needs behaviour no test was written for: the reader skips a blank line", seq: 4, why: "the task needs behaviour no test was written for: the reader skips a blank line" };
const atTaskEnd = { stage: { name: "code-config", status: "done", runId: "wf_1", attempt: 2, startedAt: null }, stages: [{ name: "code-config", status: "done" }], stop: STOP };

test("a question the session asks while a stop that asks the human stands is linked to that stop", () => {
  const repo = makeRepo({ ledger: atTaskEnd });
  openUnit(repo);

  const { code, stderr } = pb(repo, "question", "add", "--text", "Which", "test", "shows", "the", "reader", "skipping", "a", "blank", "line?");

  assert.equal(code, 0, stderr);
  assert.deepEqual(unitOf(repo).questions[0].forStop, { code: STOP.code, seq: STOP.seq });
});

test("once every question the stop raised is answered, pb status --action passes the answers on and clears the stop", () => {
  const repo = makeRepo({ ledger: atTaskEnd });
  const asked = { gate: "session", task: "Task 20", step: "the session", ambiguity: "Does the reader already have a test for it?", forStop: { code: STOP.code, seq: STOP.seq } };
  openUnit(repo, [{ ...asked, answer: "yes, in the reader tests", answeredAt: "2026-12-18T10:00:00.000Z" }]);

  const { code, stdout, stderr } = pb(repo, "status", "--action", "--json");

  assert.equal(code, 0, stderr);
  const result = pbJson(stdout);
  assert.equal(repo.ledger().stop, null, "the stop is cleared");
  assert.match(result.action, /answered every question the stop .* raised/);
  const guidance = JSON.parse(readFileSync(join(repo.dir, ".pairingbuddy", "human-guidance.json"), "utf8")).guidance;
  assert.ok(guidance.some(({ feedback }) => /already have a test for it\? Answer: yes, in the reader tests/.test(feedback)), JSON.stringify(guidance));

  const waiting = makeRepo({ ledger: atTaskEnd });
  openUnit(waiting, [asked]);
  pb(waiting, "status", "--action", "--json");
  assert.deepEqual(waiting.ledger().stop, STOP, "a stop with an open question still waits on the human");
  assert.equal(existsSync(join(waiting.dir, ".pairingbuddy", "human-guidance.json")), false);
});
