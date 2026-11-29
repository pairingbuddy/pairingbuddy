// A pb verb that fails unexpectedly is a pb bug. It is kept at .pairingbuddy/run/task/crash.json, so the views show the
// red stopped state with what pb said and the session is told once to report it, instead of "working" while nothing can
// move. The same verb going through clears it.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { makeRepo, pb } from "./cli-repo-fixture.mjs";

const crashPath = (repo) => join(repo.dir, ".pairingbuddy", "run", "task", "crash.json");

// A unit record that is not JSON makes pb question add fail in a way no verb expects.
function crashedRepo() {
  const repo = makeRepo();
  mkdirSync(join(repo.dir, ".pairingbuddy", "run"), { recursive: true });
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), "{");
  const crashed = pb(repo, "question", "add", "--text", "Is this right?");
  return { repo, crashed };
}

test("an-unexpected-failure-is-kept-with-the-verb-and-what-pb-said", () => {
  const { repo, crashed } = crashedRepo();

  assert.equal(crashed.code, 1);
  assert.match(crashed.stderr, /^pb: unexpected failure: /);
  const kept = JSON.parse(readFileSync(crashPath(repo), "utf8"));
  assert.equal(kept.verb, "question add");
  assert.equal(`pb: unexpected failure: ${kept.message}`, crashed.stderr.trim());
});

test("status-reads-a-crash-as-a-stop-and-tells-the-session-not-to-run-it-again", () => {
  const { repo } = crashedRepo();

  const { stop, action } = JSON.parse(pb(repo, "status", "--action").stdout);

  assert.equal(stop.code, "pb-crash");
  assert.equal(stop.why, "pb question add crashed");
  assert.match(stop.detail, /^pb question add failed with a bug in pb itself: /);
  assert.equal(stop.options.length, 2);
  assert.match(action, /Do not run it again/);
  assert.match(action, /only if they say pb was updated, run .*question add/i);
});

test("only-the-crashed-verb-going-through-clears-the-crash", () => {
  const { repo } = crashedRepo();

  pb(repo, "status");
  const stillThere = existsSync(crashPath(repo));
  writeFileSync(join(repo.dir, ".pairingbuddy", "run", "unit.json"), JSON.stringify({ unit: "Release", plan: "docs/plan.md", tasks: [] }));
  const retried = pb(repo, "question", "add", "--text", "Is this right?");

  assert.equal(stillThere, true);
  assert.equal(retried.code, 0, retried.stderr);
  assert.equal(existsSync(crashPath(repo)), false);
});
