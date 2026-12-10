import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULTS, GitConfigRefused, loadWorktreeGitConfig as loadGitConfig } from "../../shared-node/gitconf.mjs";
import { violations } from "./schema-check.mjs";

const SCHEMA_NAME = "git-config.schema.json";
const read = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");

// Scenario: git-config-schema (structural level only).

test("schema-accepts-defaults-and-rejects-bad-types", () => {
  const schema = JSON.parse(read(`contracts/schemas/${SCHEMA_NAME}`));
  const config = read("contracts/agent-config.yaml");

  assert.equal(schema.$schema, "http://json-schema.org/draft-07/schema#", "schema declares the pinned draft-07 version");
  assert.match(config, new RegExp(`^\\s*- ${SCHEMA_NAME.replaceAll(".", "\\.")}\\s*$`, "m"), "schema is registered in agent-config.yaml schemas list");
  assert.deepEqual(violations(schema, DEFAULTS), [], "schema accepts the gitconf DEFAULTS");
  // branch_convention has no default: it is written only once the repo's convention is found or given. leak_denylist is
  // the human's own list, written only by them. cleanup has no default either: absent, local clean-up is on.
  const OPTIONAL = ["branch_convention", "leak_denylist", "cleanup"];
  assert.deepEqual(Object.keys(schema.properties).filter((key) => !OPTIONAL.includes(key)).sort(), Object.keys(DEFAULTS).sort(), "schema describes every top-level DEFAULTS field");
  const bad = violations(schema, { ...DEFAULTS, protected_branches: "main" });
  assert.equal(bad.length, 1, "schema rejects protected_branches given as a string");
  assert.match(bad[0], /protected_branches/, "the rejection names protected_branches");
  assert.equal(DEFAULTS.worktree_root, "worktrees", "worktree_root is one of the DEFAULTS the schema accepts");
  const badRoot = violations(schema, { ...DEFAULTS, worktree_root: 5 });
  assert.equal(badRoot.length, 1, "schema rejects worktree_root given as a number");
  assert.match(badRoot[0], /worktree_root/, "the rejection names worktree_root");
});

test("state-cleanup-keeps-git-config", () => {
  const keepers = ["test-config.json", "doc-config.json", "human-guidance.json"];
  const keepLists = ["skills/coding/SKILL.md", "CLAUDE.md"].flatMap((file) =>
    read(file)
      .split("\n")
      .map((text, i) => ({ where: `${file}:${i + 1}`, text }))
      .filter(({ text }) => /except/i.test(text) && keepers.every((name) => text.includes(name))),
  );

  assert.ok(keepLists.length >= 3, `found the SKILL.md (two) and CLAUDE.md keep-lists, got ${keepLists.length}`);
  for (const { where, text } of keepLists) {
    assert.ok(text.includes("git-config.json"), `${where} keep-list names git-config.json`);
  }
});

// Loads a git-config.json holding the given text from a throwaway root and returns the refusal it throws.
const refusalFor = (t, text) => {
  const root = mkdtempSync(join(tmpdir(), "gitconf-schema-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".pairingbuddy"));
  writeFileSync(join(root, ".pairingbuddy", "git-config.json"), text);
  try {
    loadGitConfig(root);
  } catch (error) {
    return error;
  }
  assert.fail("loading the config was expected to be refused");
};

test("base-branch-given-a-number-is-refused", (t) => {
  const error = refusalFor(t, JSON.stringify({ pr: { base_branch: 5 } }));

  assert.ok(error instanceof GitConfigRefused, "the refusal is a GitConfigRefused");
  assert.equal(error.message, 'git-config.json: field "pr.base_branch" must be a string or null, got 5', "the refusal names the field, the rule and the value");
});

for (const [value, got] of [[-1, "-1"], [1.5, "1.5"], ["2", "string"]]) {
  test(`stack-depth-${JSON.stringify(value)}-is-refused`, (t) => {
    const error = refusalFor(t, JSON.stringify({ pr: { stack_depth: value } }));

    assert.ok(error instanceof GitConfigRefused, "the refusal is a GitConfigRefused");
    assert.ok(error.message.endsWith(`got ${got}`), `the refusal ends with "got ${got}": ${error.message}`);
  });
}

test("schema-stack-depth-minimum-is-zero", () => {
  const schema = JSON.parse(read(`contracts/schemas/${SCHEMA_NAME}`));

  assert.equal(schema.properties.pr.properties.stack_depth.minimum, 0, "the schema keeps stack_depth non-negative");
});

test("worktree-root-non-string-is-refused-naming-the-field", (t) => {
  const error = refusalFor(t, JSON.stringify({ worktree_root: 5 }));

  assert.ok(error instanceof GitConfigRefused, "the refusal is a GitConfigRefused");
  assert.equal(error.message, 'git-config.json: field "worktree_root" must be of type string, got 5', "the refusal names the field, the rule and the value");
});

// Scenario: worktree-root-validation.
test("schema-declares-worktree-root-as-a-string", () => {
  const schema = JSON.parse(read(`contracts/schemas/${SCHEMA_NAME}`));

  assert.equal(schema.properties.worktree_root?.type, "string", "the schema declares worktree_root as a string property");
  assert.deepEqual(violations(schema, { worktree_root: "worktrees" }), [], "a config holding a string worktree_root validates");
  const bad = violations(schema, { worktree_root: 5 });
  assert.ok(bad.some((message) => /worktree_root/.test(message)), `the schema rejects a worktree_root given as a number, naming it: ${JSON.stringify(bad)}`);
});
