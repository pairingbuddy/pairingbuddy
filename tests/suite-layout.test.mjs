import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { REPO_ROOT } from "./contracts/files.mjs";

// What `node --test tests/` picks up on its own: *.test.mjs, and test-*.mjs.
const isDiscovered = (name) => name.endsWith(".test.mjs") || /^test-.*\.mjs$/.test(name);

const filesUnder = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesUnder(join(dir, entry.name)) : [join(dir, entry.name)],
  );

const read = (name) => readFileSync(join(REPO_ROOT, name), "utf8");

test("the smoke runs stay out of the default run", () => {
  const discovered = filesUnder(join(REPO_ROOT, "tests", "smoke"))
    .filter((file) => isDiscovered(file.split("/").pop()))
    .map((file) => relative(REPO_ROOT, file));

  assert.deepEqual(discovered, [], `smoke files the default run would pick up: ${discovered}`);
});

test("the integration checks skip unless they are asked for", () => {
  const source = read("tests/code-config-integration.test.mjs");

  assert.match(source, /PB_INTEGRATION === "1"/);
  assert.equal(source.match(/\{ skip: OPT_IN \}/g)?.length, 3);
});

test("the docs name one command for the whole suite", () => {
  for (const doc of ["CLAUDE.md", "CONTRIBUTING.md"]) {
    assert.match(read(doc), /^node --test tests\/$/m, `${doc} names no \`node --test tests/\``);
  }
});
