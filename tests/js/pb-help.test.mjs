// pb --help, pb help and pb <verb> --help print usage from the one table the usage errors come from, so an agent finds
// the verbs without guessing and the help never drifts from what pb refuses.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { HUMAN_HEADING, SESSION_HEADING, USAGE, VERBS } from "../../cli/pb.mjs";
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

test("a usage error prints the same line as the verb's help", () => {
  const repo = makeRepo();

  const result = pb(repo, "question", "add");

  assert.equal(result.code, 2);
  assert.equal(result.stderr, `pb: usage: ${USAGE["question add"]}\n`);
});
