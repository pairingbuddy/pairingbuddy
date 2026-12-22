// A question the session has between units: it is kept with no unit open, the human can answer it, and the next unit
// carries it without letting it hold that unit's publish.
import "./isolated-tmpdir.mjs";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { publishQuestions } from "../../shared-node/questions.mjs";
import { clearQuestionsInUnit, closeUnit } from "../../shared-node/unit-files.mjs";
import { makeRepo, pb } from "./cli-repo-fixture.mjs";

const run = (repo, name) => join(repo.dir, ".pairingbuddy", "run", name);
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

describe("plan-level questions", () => {
  test("with no unit open the question is kept and can be answered", () => {
    const repo = makeRepo({ openTask: false, remote: true });

    const added = pb(repo, "question", "add", "--text", "Drop the cache task?");
    const answered = pb(repo, "human", "answer", "1", "yes");

    assert.equal(added.code, 0, added.stderr);
    assert.equal(answered.code, 0, answered.stderr);
    const [question] = readJson(run(repo, "plan-questions.json")).questions;
    assert.equal(question.ambiguity, "Drop the cache task?");
    assert.equal(question.answer, "yes");
  });

  test("the next unit carries an open one an older pb left, and its publish does not wait on it or lose it", () => {
    const repo = makeRepo({ openTask: false, remote: true });
    writeFileSync(run(repo, "plan-questions.json"), JSON.stringify({ questions: [{ gate: "plan", task: "the plan", step: "the session", ambiguity: "Drop the cache task?" }] }));

    const opened = pb(repo, "unit", "open", "--type", "feat", "--slug", "x");

    assert.equal(opened.code, 0, opened.stderr);
    const unit = readJson(run(repo, "unit.json"));
    assert.equal(unit.questions?.[0]?.ambiguity, "Drop the cache task?");
    assert.equal(existsSync(run(repo, "plan-questions.json")), false);
    assert.equal(publishQuestions(unit).length, 0, "publish does not ask it");

    clearQuestionsInUnit(repo.dir);
    closeUnit(join(repo.dir, ".pairingbuddy", "run"));

    assert.equal(readJson(run(repo, "plan-questions.json")).questions[0].ambiguity, "Drop the cache task?");
  });
});
