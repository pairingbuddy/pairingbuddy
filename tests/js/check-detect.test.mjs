// The checks a project runs besides its tests (typecheck, lint): pb finds them so a full suite that leaves one out says so.
import "./isolated-tmpdir.mjs";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { checkCoverage, missingChecks } from "../../shared-node/check-detect.mjs";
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

  // A configured command that runs the same tool with the same arguments is the same check, whatever runner flags it adds.
  test("a check configured with extra runner flags is not proposed again", () => {
    const root = project({ "uv.lock": "", "pyproject.toml": "[tool.ruff]\nline-length = 100\n" });

    assert.deepEqual(missingChecks({ ...CONFIG, lint_commands: ["uv run --extra dev ruff check ."] }, root), []);
  });

  // A workspace's members are checked as one: the tests name only some packages, and a check per package misses the rest.
  const WORKSPACE = {
    "web/pnpm-lock.yaml": "",
    "web/pnpm-workspace.yaml": "packages:\n  - api\n  # shared code\n  - libs/*\n  - ui\n",
    "web/package.json": JSON.stringify({ private: true }),
    "web/api/package.json": JSON.stringify({ scripts: { typecheck: "tsc --noEmit", lint: "eslint ." } }),
    "web/ui/package.json": JSON.stringify({ scripts: { typecheck: "tsc --noEmit" } }),
    "web/libs/money/package.json": JSON.stringify({ scripts: { typecheck: "tsc --noEmit", lint: "eslint ." } }),
    "web/libs/dates/package.json": JSON.stringify({ scripts: { "lint:fix": "eslint --fix ." } }),
  };
  const WEB_CONFIG = { source_directory: "web", runners: { api: { test_directory: "web/api" } } };

  test("in a pnpm workspace, each check runs across every member, not only the packages the tests name", () => {
    const root = project(WORKSPACE);

    assert.deepEqual(missingChecks(WEB_CONFIG, root), ["pnpm --dir web -r --if-present run lint", "pnpm --dir web -r --if-present run typecheck"]);
  });

  test("a pnpm workspace check configured with other spellings of the same flags is not proposed again", () => {
    const root = project(WORKSPACE);
    const lint_commands = ["pnpm -C web --recursive run lint", "pnpm --if-present -r --dir=web typecheck"];

    assert.deepEqual(missingChecks({ ...WEB_CONFIG, lint_commands }, root), []);
  });

  test("the same script run in one package, or in another folder, is a different check", () => {
    const root = project(WORKSPACE);
    const lint_commands = ["pnpm --dir web run lint", "pnpm --dir web/api -r run typecheck"];

    assert.deepEqual(missingChecks({ ...WEB_CONFIG, lint_commands }, root), ["pnpm --dir web -r --if-present run lint", "pnpm --dir web -r --if-present run typecheck"]);
  });

  test("an npm workspace check configured with its flags in another order is not proposed again", () => {
    const root = project({
      "web/package-lock.json": "",
      "web/package.json": JSON.stringify({ private: true, workspaces: ["api"] }),
      "web/api/package.json": JSON.stringify({ scripts: { lint: "eslint ." } }),
    });

    assert.deepEqual(missingChecks({ ...WEB_CONFIG, lint_commands: ["npm run lint --prefix web/ --if-present -ws"] }, root), []);
  });

  test("a workspace root's own script for a check is used in place of the recursive run", () => {
    const root = project({ ...WORKSPACE, "web/package.json": JSON.stringify({ private: true, scripts: { typecheck: "tsc -b" } }) });

    assert.deepEqual(missingChecks(WEB_CONFIG, root), ["pnpm --dir web -r --if-present run lint", "pnpm --dir web run typecheck"]);
  });

  test("in an npm workspace, each check runs across every member", () => {
    const root = project({
      "package.json": JSON.stringify({ private: true, workspaces: ["packages/*"] }),
      "packages/api/package.json": JSON.stringify({ scripts: { typecheck: "tsc --noEmit" } }),
      "packages/ui/package.json": JSON.stringify({ scripts: { typecheck: "tsc --noEmit" } }),
    });

    assert.deepEqual(missingChecks({ source_directory: "packages/api/src", runners: {} }, root), ["npm run typecheck --workspaces --if-present"]);
  });

  test("in a yarn workspace, each check runs in every member that has it", () => {
    const root = project({
      "yarn.lock": "",
      "package.json": JSON.stringify({ private: true, workspaces: { packages: ["packages/*"] } }),
      "packages/api/package.json": JSON.stringify({ scripts: { typecheck: "tsc --noEmit" } }),
      "packages/docs/package.json": JSON.stringify({ scripts: {} }),
      "packages/ui/package.json": JSON.stringify({ scripts: { typecheck: "tsc --noEmit" } }),
    });

    assert.deepEqual(missingChecks({ source_directory: "packages/api/src", runners: {} }, root), ["yarn --cwd packages/api run typecheck", "yarn --cwd packages/ui run typecheck"]);
  });

  test("each workspace check names the members it covers and the members with no such script", () => {
    const root = project(WORKSPACE);

    assert.deepEqual(checkCoverage(WEB_CONFIG, root), [
      { check: "pnpm --dir web -r --if-present run lint", covers: ["web/api", "web/libs/money"], none: ["web/libs/dates", "web/ui"] },
      { check: "pnpm --dir web -r --if-present run typecheck", covers: ["web/api", "web/libs/money", "web/ui"], none: ["web/libs/dates"] },
    ]);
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

  test("pb checks says which members each workspace check covers and which have none", () => {
    const repo = makeRepo({ openTask: false });
    for (const [name, text] of Object.entries(WORKSPACE)) {
      mkdirSync(join(repo.dir, name, ".."), { recursive: true });
      writeFileSync(join(repo.dir, name), text);
    }
    writeFileSync(join(repo.dir, ".pairingbuddy", "test-config.json"), JSON.stringify({ ...WEB_CONFIG, lint_commands: ["pnpm --dir web -r --if-present run lint"] }));

    const printed = JSON.parse(pb(repo, "checks").stdout);

    assert.deepEqual(printed.missing, ["pnpm --dir web -r --if-present run typecheck"]);
    assert.deepEqual(printed.coverage.map(({ check, covers, none }) => [check, covers.length, none]), [
      ["pnpm --dir web -r --if-present run lint", 2, ["web/libs/dates", "web/ui"]],
      ["pnpm --dir web -r --if-present run typecheck", 3, ["web/libs/dates"]],
    ]);
  });
});
