// pb --help, pb help and pb <verb> --help print usage from the one table the usage errors come from, so an agent finds
// the verbs without guessing and the help never drifts from what pb refuses.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { EFFECTS, HUMAN_HEADING, ROUTINE_VERBS, SESSION_HEADING, USAGE, VERBS } from "../../cli/pb.mjs";
import { VERB_CLASSES } from "../../shared-node/verbs.mjs";
import { makeRepo, pb } from "./cli-repo-fixture.mjs";

test("pb <verb> --help prints that verb's usage and exits 0", () => {
  const repo = makeRepo();

  const result = pb(repo, "question", "add", "--help");

  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, `usage: ${USAGE["question add"]}\n`);
});

const usageLines = (verbs) => verbs.map((verb) => `  ${USAGE[verb]}`);
const sessionVerbs = Object.keys(VERBS).filter((verb) => !VERB_CLASSES.human.includes(verb));
const humanVerbs = Object.keys(VERBS).filter((verb) => VERB_CLASSES.human.includes(verb));

for (const line of [["--help"], ["-h"], ["help"]]) {
  test(`pb ${line[0]} lists every verb pb accepts, the human's under their own heading, and exits 0`, () => {
    const repo = makeRepo();

    const result = pb(repo, ...line);

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.stdout.trimEnd().split("\n"), [SESSION_HEADING, ...usageLines(sessionVerbs), HUMAN_HEADING, ...usageLines(humanVerbs)]);
  });
}

test("pb --help names every verb pb accepts", () => {
  const repo = makeRepo();

  const printed = pb(repo, "--help").stdout.split("\n");

  const missing = Object.keys(VERBS).filter((verb) => !printed.includes(`  ${USAGE[verb]}`));
  assert.deepEqual(missing, [], "a verb pb accepts is missing from pb --help");
});

test("pb human --help lists the human's verbs", () => {
  const repo = makeRepo();

  const result = pb(repo, "human", "--help");

  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.stdout.trimEnd().split("\n"), [HUMAN_HEADING, ...usageLines(humanVerbs)]);
});

test("pb <first word> --help lists the verbs that start with it", () => {
  const repo = makeRepo();

  const result = pb(repo, "question", "--help");

  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.stdout.trimEnd().split("\n").slice(1), [`  ${USAGE["question settle"]}`, `  ${USAGE["question add"]}`]);
});

test("every verb has one usage line, and pb's usage errors name no other", () => {
  const source = readFileSync(new URL("../../cli/pb.mjs", import.meta.url), "utf8");

  assert.deepEqual(Object.keys(USAGE).sort(), Object.keys(VERBS).sort());
  assert.deepEqual(source.match(/["`]usage: pb /g) ?? [], [], "a usage error writes its own line instead of taking USAGE's");
});

// A verb that ends, moves, drops or rewrites anything says what in its help, so a session can tell what it does to an
// unfinished task before running it (live, 2026-12-17: pb run end's help did not say, so it could not be used safely).
test("pb run end --help says what happens to an unfinished task: its box, its work, and taking it up again", () => {
  const repo = makeRepo();

  const result = pb(repo, "run", "end", "--help");

  assert.equal(result.code, 0, result.stderr);
  const [usage, effect] = result.stdout.trimEnd().split("\n");
  assert.equal(usage, `usage: ${USAGE["run end"]}`);
  assert.match(effect, /unticked/);
  assert.match(effect, /commits stay/);
  assert.match(effect, /pb plan next names it again/);
});

test("every verb is either one that ends, moves, clears or rewrites work, whose help says what it does, or a routine one", () => {
  const repo = makeRepo();
  const effects = Object.keys(EFFECTS);

  assert.deepEqual([...effects, ...ROUTINE_VERBS].sort(), Object.keys(VERBS).sort(), "each verb is classed exactly once");
  for (const verb of effects) assert.match(EFFECTS[verb], /\b(stays?|kept|keeps|keeping|not touched|goes|nothing else|unchanged)\b/, `${verb} says what it keeps`);
  for (const verb of effects) {
    const shown = pb(repo, ...verb.split(" "), "--help").stdout;
    assert.equal(shown, `usage: ${USAGE[verb]}\n${EFFECTS[verb]}\n`, verb);
  }
});

test("a usage error prints the same line as the verb's help", () => {
  const repo = makeRepo();

  const result = pb(repo, "question", "add");

  assert.equal(result.code, 2);
  assert.equal(result.stderr, `pb: usage: ${USAGE["question add"]}\n`);
});
