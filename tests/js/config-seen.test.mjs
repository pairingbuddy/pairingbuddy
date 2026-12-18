// A refusal about the test settings is asked with what changed in them, so the human accepts what they see. The file is
// often untracked (.pairingbuddy/ is pb's state), so git shows nothing: pb keeps the last copy a run read as good and
// diffs the file against it.
import "./isolated-tmpdir.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { lineDiff } from "../../shared-node/ask-evidence.mjs";
import { configDiff, keepConfigSeen } from "../../shared-node/config-seen.mjs";
import { validatedConfigHash } from "../../shared-node/test-run.mjs";

const OLD = '{\n  "runners": {\n    "node": {\n      "timeout_seconds": 60\n    }\n  }\n}\n';
const NEW = '{\n  "runners": {\n    "node": {\n      "timeout_seconds": 600\n    }\n  }\n}\n';

test("the line diff of two texts names only the lines that changed, in order", () => {
  assert.equal(lineDiff(OLD, NEW), '-      "timeout_seconds": 60\n+      "timeout_seconds": 600');
  assert.equal(lineDiff(OLD, OLD), "");
});

test("a refusal about test-config.json carries the diff against the last copy a run read as good", () => {
  const root = mkdtempSync(join(tmpdir(), "pb-config-seen-"));
  mkdirSync(join(root, ".pairingbuddy", "run"), { recursive: true });
  keepConfigSeen(root, Buffer.from(OLD));
  writeFileSync(join(root, ".pairingbuddy", "test-config.json"), NEW);

  assert.equal(configDiff(root, "the config hash changed: .pairingbuddy/test-config.json is not the file this run opened with", () => null), '-      "timeout_seconds": 60\n+      "timeout_seconds": 600');
  assert.equal(configDiff(root, "a refusal about something else", () => null), null);
});

test("the file a run pins is the copy kept, so a later change diffs against it", () => {
  const root = mkdtempSync(join(tmpdir(), "pb-config-seen-"));
  mkdirSync(join(root, ".pairingbuddy", "run"), { recursive: true });
  const config = JSON.stringify({ source_directory: ".", runners: { fake: { name: "fake", command: "node fake.mjs", test_directory: "tests", file_pattern: "*.mjs", run_args: [] } }, default_runner: "fake" }, null, 2);
  writeFileSync(join(root, ".pairingbuddy", "test-config.json"), config);

  validatedConfigHash(root);
  writeFileSync(join(root, ".pairingbuddy", "test-config.json"), config.replace('"run_args": []', '"run_args": ["--bail"]'));

  assert.equal(JSON.parse(readFileSync(join(root, ".pairingbuddy", "run", "config-seen.json"), "utf8")).text, config);
  assert.match(configDiff(root, "test-config.json changed", () => null), /^- {6}"run_args": \[\]\n\+ {6}"run_args": \["--bail"\]$/);
});

test("git's own diff of the file comes first when it shows one", () => {
  const root = mkdtempSync(join(tmpdir(), "pb-config-seen-"));

  assert.equal(configDiff(root, "test-config.json changed", (args) => (args[0] === "diff" ? "+x" : null)), "+x");
});
