// The checks a project runs besides its tests (typecheck, lint): pb finds them so a full suite that leaves one out says so.
import "./isolated-tmpdir.mjs";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { missingChecks } from "../../shared-node/check-detect.mjs";
import { lintNote } from "../../shared-node/test-run.mjs";
import { makeRepo, pb } from "./cli-repo-fixture.mjs";

function project(files) {
  const root = mkdtempSync(join(tmpdir(), "pb-checks-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(root, name, ".."), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
}

const CONFIG = { source_directory: "app/api/src", runners: { unit: { test_directory: "app/api/tests" } } };

describe("check detection", () => {
  test("finds the typecheck and lint scripts the full suite does not run, in the package the tests belong to", () => {
    const root = project({
      "pnpm-lock.yaml": "",
      "package.json": JSON.stringify({ scripts: { lint: "eslint .", "lint:fix": "eslint . --fix", build: "x" } }),
      "app/api/package.json": JSON.stringify({ scripts: { typecheck: "tsc --noEmit" } }),
    });

    assert.deepEqual(missingChecks({ ...CONFIG, lint_commands: ["pnpm run lint"] }, root), ["pnpm --dir app/api run typecheck"]);
    assert.deepEqual(missingChecks(CONFIG, root), ["pnpm run lint", "pnpm --dir app/api run typecheck"]);
  });

  test("pb checks lists them, and the full suite's lint note names them", () => {
    const repo = makeRepo({ openTask: false });
    writeFileSync(join(repo.dir, "package.json"), JSON.stringify({ scripts: { typecheck: "tsc --noEmit" } }));

    const result = pb(repo, "checks");
    const note = lintNote({ lint_commands: ["eslint ."] }, repo.dir);

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).missing, ["npm run typecheck"]);
    assert.match(note.lint ?? "", /npm run typecheck/);
  });
});
