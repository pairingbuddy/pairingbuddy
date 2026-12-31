// A runner pb adds for a test file no runner takes owns only what it was added for: the nearest folder above the file with
// a package manifest, else the file's own folder. Live: a project's one node:test file had no manifest above it, pb scoped
// the runner it added to the file's top folder with a pattern taking every *.test.ts there, so the runner took the other
// packages' test files, which then failed under node --test, and a human's removal of that runner came back on the next read.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runnerFor } from "../../shared-node/ready.mjs";

function projectWith(files) {
  const root = mkdtempSync(join(tmpdir(), "runner-for-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

test("a test file with no package manifest above it gets a runner scoped to its own folder", () => {
  const root = projectWith({ "orders/tools/widget/src/widget.test.ts": "", "orders/billing/src/total.test.ts": "" });

  const { runner } = runnerFor(root, { runners: {} }, "orders/tools/widget/src/widget.test.ts");

  assert.equal(runner.test_directory, "orders/tools/widget/src");
  assert.equal(runner.file_pattern, "*.test.ts");
});

test("a test file under a package gets a runner scoped to that package's folder", () => {
  const root = projectWith({ "orders/widget/package.json": '{"devDependencies":{"vitest":"1"}}', "orders/widget/src/widget.test.ts": "" });

  const { runner } = runnerFor(root, { runners: {} }, "orders/widget/src/widget.test.ts");

  assert.equal(runner.test_directory, "orders/widget");
  assert.equal(runner.command, "npx --prefix orders/widget vitest run");
});

test("runners pb added for other folders of the same name keep theirs: the new one gets an id of its own", () => {
  const root = projectWith({ "orders/billing/src/total.test.ts": "" });
  const config = { runners: { src: { test_directory: "orders/tools/src" }, "src-tests": { test_directory: "orders/report/src" } } };

  const { id } = runnerFor(root, config, "orders/billing/src/total.test.ts");

  assert.equal(Object.hasOwn(config.runners, id), false, `${id} is a runner already`);
});
