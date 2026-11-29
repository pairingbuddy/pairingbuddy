// pb --help, pb help and pb <verb> --help print usage from the one table the usage errors come from, so an agent finds
// the verbs without guessing and the help never drifts from what pb refuses.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { USAGE, VERBS } from "../../cli/pb.mjs";
import { VERB_CLASSES } from "../../shared-node/verbs.mjs";
import { makeRepo, pb } from "./cli-repo-fixture.mjs";

test("pb <verb> --help prints that verb's usage and exits 0", () => {
  const repo = makeRepo();

  const result = pb(repo, "question", "add", "--help");

  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, `usage: ${USAGE["question add"]}\n`);
});

for (const line of [["--help"], ["-h"], ["help"]]) {
  test(`pb ${line[0]} lists every verb but the human's, one usage line each, and exits 0`, () => {
    const repo = makeRepo();

    const result = pb(repo, ...line);

    assert.equal(result.code, 0, result.stderr);
    const listed = Object.keys(VERBS).filter((verb) => !VERB_CLASSES.human.includes(verb)).map((verb) => `  ${USAGE[verb]}`);
    assert.deepEqual(result.stdout.trimEnd().split("\n").slice(1), listed);
  });
}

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
