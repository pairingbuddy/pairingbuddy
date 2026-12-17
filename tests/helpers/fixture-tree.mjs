// A copy of the workflow bundler fixture source tree, safe to extend or break per test.
import { cpSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { REPO_ROOT } from "./run-hook.mjs";

export const FIXTURE_ROOT = join(REPO_ROOT, "tests", "fixtures", "workflow_bundler");

export function fixtureTree() {
  const root = join(mkdtempSync(join(tmpdir(), "fixture-tree-")), "root");
  cpSync(FIXTURE_ROOT, root, { recursive: true });
  return root;
}
