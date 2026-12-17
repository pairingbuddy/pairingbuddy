// Tests for the workflow bundler (scripts/build-workflows.mjs).
//
// Covers scenarios bundle-builds-self-contained-script, build-is-reproducible and
// bare-invocation-returns-not-started. The tests call node via subprocess against a
// fixture source tree under tests/fixtures/ built into a temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import {
  BUILD_SCRIPT,
  FIXTURE_ROOT,
  MAX_BUNDLE_LINE,
  REPO_ROOT,
  appendTo,
  assertCleanFailure,
  assertNothingWritten,
  buildOk,
  runBuild,
  runNode,
  workspace,
} from "./bundler-helpers.mjs";

// Builds the fixture tree, asserts the build succeeded, and returns the path of trivial.js.
function buildTrivialStage(root, out) {
  buildOk(root, out);
  return join(out, "trivial.js");
}

const trivialStagePath = (root) => join(root, "workflows-src", "stages", "trivial.mjs");

test("trivial stage emits one file", (t) => {
  const { root, out, src } = workspace(t);

  const result = runBuild(src, out, root);

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readdirSync(out), ["trivial.js"], "one output file per stage");
});

test("built file has no imports and starts with meta", (t) => {
  const { root, out } = workspace(t);

  const built = readFileSync(buildTrivialStage(root, out), "utf8");

  assert.ok(built.startsWith("export const meta = {"), "meta must be the first statement");
  assert.ok(!/^\s*import\b/m.test(built), "built file must contain no import");
});

test("built file contains shared code", (t) => {
  const { root, out } = workspace(t);
  const sharedSource = readFileSync(join(root, "workflows-src", "shared", "greet.mjs"), "utf8");

  const built = readFileSync(buildTrivialStage(root, out), "utf8");

  assert.ok(built.includes(sharedSource.trim()), "shared code must be inlined into the built file");
});

test("built file inlines declared json", (t) => {
  const { root, out } = workspace(t);
  const declared = { answer: 42 };
  writeFileSync(join(root, "data", "answer.json"), JSON.stringify(declared));
  const sharedSource = readFileSync(join(root, "workflows-src", "shared", "greet.mjs"), "utf8");

  const built = readFileSync(buildTrivialStage(root, out), "utf8");

  const match = /^const ANSWER = (\{.*?^\});$/ms.exec(built);
  assert.ok(match, "declared JSON must appear as a const named ANSWER");
  assert.deepEqual(JSON.parse(match[1]), declared, "inlined value must equal the declared file");
  assert.ok(!built.includes("pb-inline"), "the pb-inline directive line must be removed from the output");
  assert.ok(
    built.indexOf("if (args === undefined)") < match.index && match.index < built.indexOf(sharedSource.trim()),
    "the constant must sit after the meta and guard and before the shared code",
  );
});

test("built file inlines declared json across lines", (t) => {
  const { root, out } = workspace(t);
  writeFileSync(join(root, "data", "answer.json"), JSON.stringify({ answer: 42, nested: { items: [1, 2] } }));

  const built = readFileSync(buildTrivialStage(root, out), "utf8");

  assert.ok(built.includes("const ANSWER = {\n"), "inlined JSON must be pretty-printed, one value per line");
  assert.ok(built.includes('"items": [\n'), "nested values must be pretty-printed too");
});

test("build refuses inlined json with a line over the limit", (t) => {
  const { root, out, src } = workspace(t);
  writeFileSync(join(root, "data", "answer.json"), JSON.stringify({ brief: "x".repeat(MAX_BUNDLE_LINE) }));

  const result = runBuild(src, out, root);

  assertCleanFailure(result, "data/answer.json");
  assert.ok(result.stderr.includes(String(MAX_BUNDLE_LINE)), "the message must name the limit");
  assertNothingWritten(out);
});

test("build fails when declared json missing", (t) => {
  const { root, out, src } = workspace(t);
  appendTo(trivialStagePath(root), "\n// pb-inline MISSING data/missing.json\n");

  const result = runBuild(src, out, root);

  assertCleanFailure(result, "trivial.mjs");
  assert.ok(result.stderr.includes("data/missing.json"), "the message must name the missing path");
  assertNothingWritten(out);
});

test("rebuild matches golden output", (t) => {
  // test_case_id: rebuild-gives-identical-bytes
  const { root, out } = workspace(t);
  const golden = readFileSync(join(FIXTURE_ROOT, "expected", "trivial.js"));

  const built = readFileSync(buildTrivialStage(root, out));

  assert.ok(
    built.equals(golden),
    "built output must equal the committed golden file (paths, dates and shared-file order)",
  );
});

const BARE_INVOCATION_RUNNER = `
const { readFileSync } = require('node:fs');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const body = readFileSync(process.argv[1], 'utf8').replace(/^export /gm, '');
const agent = () => { throw new Error('agent called during a bare invocation'); };
new AsyncFunction('args', 'agent', body)(undefined, agent)
  .then((result) => console.log(JSON.stringify(result)));
`;

// Runs a built script under node as a bare invocation: args undefined, agent throws.
function runBareInvocation(script) {
  return runNode(["-e", BARE_INVOCATION_RUNNER, script]);
}

test("every built script returns started false", (t) => {
  // test_case_id: every-built-script-returns-started-false
  const { root, out } = workspace(t);
  buildTrivialStage(root, out);
  const scripts = [
    ...readdirSync(out).sort().map((name) => join(out, name)),
    ...readdirSync(join(REPO_ROOT, "workflows"))
      .filter((name) => name.endsWith(".js"))
      .sort()
      .map((name) => join(REPO_ROOT, "workflows", name)),
  ];

  for (const script of scripts) {
    const result = runBareInvocation(script);

    const name = basename(script);
    assert.equal(result.status, 0, `${name} did not run cleanly: ${result.stderr}`);
    assert.deepEqual(
      JSON.parse(result.stdout),
      { started: false },
      `${name} must return {started: false} before touching agent`,
    );
  }
});

const FORBIDDEN_SOURCE = [
  ["import-in-stage", "stages/trivial.mjs", "import x from 'y';"],
  ["import-in-shared", "shared/greet.mjs", "import x from 'y';"],
  ["dynamic-import-in-stage", "stages/trivial.mjs", "const m = await import('y');"],
  ["export-in-shared", "shared/greet.mjs", "export function foo() {}"],
  ["braced-import-without-space", "stages/trivial.mjs", "import{x} from 'y';"],
  ["braced-export-without-space", "stages/trivial.mjs", "const a = 1;\nexport{a};"],
  ["mid-line-import", "stages/trivial.mjs", "const a = 1; import x from 'y';"],
  ["import-meta", "stages/trivial.mjs", "const u = import.meta.url;"],
];

for (const [id, relativePath, offendingLine] of FORBIDDEN_SOURCE) {
  test(`build refuses import in source: ${id}`, (t) => {
    // test_case_id: build-refuses-import-in-source
    const { root, out, src } = workspace(t);
    appendTo(join(src, relativePath), `\n${offendingLine}\n`);

    const result = runBuild(src, out, root);

    assertCleanFailure(result, basename(relativePath));
    assertNothingWritten(out);
  });
}

const LEGAL_SOURCE = [
  ["import-in-string", "const note = 'import x from y';"],
  ["dynamic-import-in-string", "const note = 'call import(y) later';"],
  ["import-line-in-template-literal", "const note = `\nimport the data\n`;"],
  ["export-line-in-block-comment", "/*\nexport notes\n*/"],
  ["import-method-call", "const a = { import: (n) => n };\na.import(1);"],
];

for (const [id, line] of LEGAL_SOURCE) {
  test(`build accepts legal source mentioning import or export: ${id}`, (t) => {
    // test_case_id: build-refuses-import-in-source
    const { root, out, src } = workspace(t);
    appendTo(trivialStagePath(root), `\n${line}\n`);

    const result = runBuild(src, out, root);

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readdirSync(out), ["trivial.js"], "legal source must still build");
  });
}

const BAD_META_STAGES = [
  ["no-meta", "const x = 1;\n"],
  ["code-before-meta", "const x = 1;\nexport const meta = { name: 'trivial' };\n"],
  ["unclosed-multiline-meta", "export const meta = {\n  name: 'trivial',\n  extra: 1,\nconst x = 1;\n"],
];

for (const [id, stageSource] of BAD_META_STAGES) {
  test(`build refuses stage without leading meta: ${id}`, (t) => {
    // test_case_id: build-refuses-stage-without-leading-meta
    const { root, out, src } = workspace(t);
    writeFileSync(trivialStagePath(root), stageSource);

    const result = runBuild(src, out, root);

    assertCleanFailure(result, "trivial.mjs");
    assertNothingWritten(out);
  });
}

test("build refuses duplicate inline name", (t) => {
  // test_case_id: build-refuses-malformed-inline-directive
  const { root, out, src } = workspace(t);
  appendTo(trivialStagePath(root), "\n// pb-inline ANSWER data/answer.json\n");

  const result = runBuild(src, out, root);

  assertCleanFailure(result, "trivial");
  assertNothingWritten(out);
});

const MISPLACED_DIRECTIVES = [
  ["indented-in-stage", "stages/trivial.mjs", "  // pb-inline OTHER data/answer.json"],
  ["in-shared-file", "shared/greet.mjs", "// pb-inline OTHER data/answer.json"],
];

for (const [id, relativePath, directive] of MISPLACED_DIRECTIVES) {
  test(`build refuses misplaced inline directive: ${id}`, (t) => {
    // test_case_id: build-refuses-malformed-inline-directive
    const { root, out, src } = workspace(t);
    appendTo(join(src, relativePath), `\n${directive}\n`);

    const result = runBuild(src, out, root);

    assertCleanFailure(result, basename(relativePath));
    assertNothingWritten(out);
  });
}

const MODULE_SOURCE = "export function twice(n) {\n  return n * 2;\n}\n\nexport const LIMIT = 3;\n";

// Writes a module under the fixture tree's shared-node/ and returns its relative path.
function addModule(root, source = MODULE_SOURCE, name = "mod.mjs") {
  const directory = join(root, "shared-node");
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, name), source);
  return `shared-node/${name}`;
}

// Appends one pb-inline-module directive per path to the trivial stage.
function declareModules(root, ...paths) {
  appendTo(trivialStagePath(root), `${paths.map((path) => `\n// pb-inline-module ${path}`).join("")}\n`);
}

test("module directive inlines module body", (t) => {
  // test_case_id: inlines-keys-and-labels
  const { root, out } = workspace(t);
  declareModules(root, addModule(root));

  const built = readFileSync(buildTrivialStage(root, out), "utf8");

  assert.ok(built.includes("function twice(n) {\n  return n * 2;\n}"), "the module body must be inlined");
  assert.ok(built.includes("const LIMIT = 3;"), "every export of the module must be inlined");
  assert.ok(!built.includes("pb-inline-module"), "the directive line must be removed from the output");
});

test("module export keyword is stripped", (t) => {
  // test_case_id: export-keyword-stripped
  const { root, out } = workspace(t);
  declareModules(root, addModule(root));

  const built = readFileSync(buildTrivialStage(root, out), "utf8");

  const exports = built.match(/^export .*$/gm);
  assert.equal(exports.length, 1, `only the meta may keep export: ${exports}`);
  assert.ok(exports[0].startsWith("export const meta"), `only the meta may keep export: ${exports}`);
});

test("real shared-node modules inline into code-config", (t) => {
  // test_case_id: inlines-keys-and-labels
  const { out } = workspace(t);

  const result = runBuild(join(REPO_ROOT, "workflows-src"), out, REPO_ROOT);

  assert.equal(result.status, 0, result.stderr);
  const built = readFileSync(join(out, "code-config.js"), "utf8");
  for (const name of ["keys.mjs", "labels.mjs"]) {
    const source = readFileSync(join(REPO_ROOT, "shared-node", name), "utf8");
    const body = source.replace(/^export /gm, "").trim();
    assert.ok(built.includes(body), `${name} body must be inlined with export stripped`);
  }
  assert.equal(built.match(/^export /gm).length, 1, "only meta may keep export");
});

test("committed code-config matches a fresh build", () => {
  // test_case_id: built-output-passes-compile-checks
  const result = runNode([BUILD_SCRIPT, "--check"]);

  assert.equal(result.status, 0, result.stderr);
});

test("build fails when module path missing", (t) => {
  // test_case_id: build-refuses-malformed-inline-directive
  const { root, out, src } = workspace(t);
  declareModules(root, "shared-node/absent.mjs");

  const result = runBuild(src, out, root);

  assertCleanFailure(result, "trivial.mjs");
  assert.ok(result.stderr.includes("shared-node/absent.mjs"), "the message must name the missing path");
  assertNothingWritten(out);
});

test("build refuses module inlined twice", (t) => {
  // test_case_id: build-refuses-malformed-inline-directive
  const { root, out, src } = workspace(t);
  const path = addModule(root);
  declareModules(root, path, path);

  const result = runBuild(src, out, root);

  assertCleanFailure(result, "trivial.mjs");
  assert.ok(result.stderr.includes("more than once"), result.stderr);
  assertNothingWritten(out);
});

const MODULE_FAILURES = [
  ["syntax-error", "export function broken( {\n"],
  ["import-statement", "import x from 'y';\nexport const a = 1;\n"],
  ["braced-export-left-behind", "const a = 1;\nexport { a };\n"],
  ["braced-export-no-space", "const a = 1;\nexport {a};\n"],
  ["braced-export-split-over-lines", "const a = 1;\nexport\n{ a };\n"],
  ["star-export", "export * from './other.mjs';\n"],
  ["default-export", "export default 1;\n"],
  ["indented-export", "  export const a = 1;\n"],
];

for (const [id, source] of MODULE_FAILURES) {
  test(`build refuses module that does not compile: ${id}`, (t) => {
    // test_case_id: built-output-passes-compile-checks
    const { root, out, src } = workspace(t);
    declareModules(root, addModule(root, source, "bad.mjs"));

    const result = runBuild(src, out, root);

    assertCleanFailure(result, "bad.mjs");
    assertNothingWritten(out);
  });
}

test("braced export failure says what is wrong", (t) => {
  // test_case_id: built-output-passes-compile-checks
  const { root, out, src } = workspace(t);
  declareModules(root, addModule(root, "const a = 1;\nexport { a };\n", "bad.mjs"));

  const result = runBuild(src, out, root);

  assertCleanFailure(result, "bad.mjs");
  assert.ok(result.stderr.includes("export"), "the message must name the leftover export");
});

// Writes one more shared source file under the fixture tree.
function addShared(root, name, source) {
  writeFileSync(join(root, "workflows-src", "shared", name), source);
}

const DUPLICATE_DECLARATIONS = [
  ["function", "function helper() {\n  return 1;\n}\n"],
  ["async-function", "async function helper() {\n  return 1;\n}\n"],
  ["generator", "function* helper() {\n  yield 1;\n}\n"],
  ["exported-function", "export function helper() {\n  return 1;\n}\n"],
  ["const", "const helper = 1;\n"],
  ["let", "let helper = 1;\n"],
  ["var", "var helper = 1;\n"],
  ["class", "class helper {}\n"],
];

for (const [id, declaration] of DUPLICATE_DECLARATIONS) {
  test(`build refuses a name declared by two modules: ${id}`, (t) => {
    // test_case_id: built-output-passes-compile-checks
    const { root, out, src } = workspace(t);
    const first = addModule(root, "function helper() {\n  return 2;\n}\n", "first.mjs");
    const second = addModule(root, declaration, "second.mjs");
    declareModules(root, first, second);

    const result = runBuild(src, out, root);

    assertCleanFailure(result, "first.mjs");
    assert.ok(result.stderr.includes("second.mjs"), "the message must name both sources");
    assert.ok(result.stderr.includes("helper"), "the message must name the duplicate");
    assertNothingWritten(out);
  });
}

test("build refuses a module redeclaring a shared function", (t) => {
  // test_case_id: built-output-passes-compile-checks
  const { root, out, src } = workspace(t);
  addShared(root, "zhelper.mjs", "function helper() {\n  return 1;\n}\n");
  declareModules(root, addModule(root, "function helper() {\n  return 2;\n}\n"));

  const result = runBuild(src, out, root);

  assertCleanFailure(result, "zhelper.mjs");
  assert.ok(result.stderr.includes("mod.mjs"), "the message must name both sources");
  assertNothingWritten(out);
});

test("build refuses a stage redeclaring a module function", (t) => {
  // test_case_id: built-output-passes-compile-checks
  const { root, out, src } = workspace(t);
  declareModules(root, addModule(root, "function helper() {\n  return 2;\n}\n"));
  appendTo(trivialStagePath(root), "\nfunction helper() {\n  return 3;\n}\n");

  const result = runBuild(src, out, root);

  assertCleanFailure(result, "trivial.mjs");
  assert.ok(result.stderr.includes("mod.mjs"), "the message must name both sources");
  assertNothingWritten(out);
});

test("build refuses two shared files declaring one function", (t) => {
  // test_case_id: built-output-passes-compile-checks
  const { root, out, src } = workspace(t);
  addShared(root, "ahelper.mjs", "function helper() {\n  return 1;\n}\n");
  addShared(root, "zhelper.mjs", "function helper() {\n  return 2;\n}\n");

  const result = runBuild(src, out, root);

  assertCleanFailure(result, "ahelper.mjs");
  assert.ok(result.stderr.includes("zhelper.mjs"), "the message must name both sources");
  assertNothingWritten(out);
});

test("build allows a nested name matching a module function", (t) => {
  // test_case_id: built-output-passes-compile-checks
  const { root, out } = workspace(t);
  const source = "export function outer() {\n  function helper() {}\n  return helper;\n}\n";
  const other = "export function helper() {\n  return 2;\n}\n";
  declareModules(root, addModule(root, source), addModule(root, other, "b.mjs"));

  buildTrivialStage(root, out);
});

test("build refuses dynamic import in module", (t) => {
  // test_case_id: built-output-passes-compile-checks
  const { root, out, src } = workspace(t);
  declareModules(root, addModule(root, "export async function load() {\n  return import('x');\n}\n", "dyn.mjs"));

  const result = runBuild(src, out, root);

  assertCleanFailure(result, "dyn.mjs");
  assert.ok(result.stderr.includes("dynamic import"), result.stderr);
  assertNothingWritten(out);
});

test("stage without directive stays golden when shared-node exists", (t) => {
  // test_case_id: existing-stage-output-unchanged
  const { root, out } = workspace(t);
  addModule(root);

  const built = readFileSync(buildTrivialStage(root, out));

  assert.ok(built.equals(readFileSync(join(FIXTURE_ROOT, "expected", "trivial.js"))));
});

test("coding skill does not route to code-config", () => {
  // test_case_id: coding-skill-unchanged
  const skill = readFileSync(join(REPO_ROOT, "skills", "coding", "SKILL.md"), "utf8");

  assert.ok(!skill.includes("code-config"), "no task type may route to code-config yet");
});

test("build writes mod contract from stages.json and check reports drift", (t) => {
  // test_case_id: built-output-passes-compile-checks
  const { root, out, src } = workspace(t);
  const contract = { v: 1, defaultTaskType: "x" };
  mkdirSync(join(root, "contracts"));
  writeFileSync(join(root, "contracts", "stages.json"), JSON.stringify(contract));
  const generated = join(root, "shared-node", "stages-contract.mjs");

  buildOk(root, out);

  const text = readFileSync(generated, "utf8");
  assert.ok(text.startsWith("// Generated from contracts/stages.json"), "the file says it is generated");
  assert.deepEqual(JSON.parse(text.split("export default ")[1]), contract);
  assert.equal(runBuild(src, out, root, { check: true }).status, 0);

  writeFileSync(generated, `${text}// edited\n`);
  const result = runBuild(src, out, root, { check: true });

  assert.notEqual(result.status, 0);
  assert.ok(result.stderr.includes("differs: shared-node/stages-contract.mjs"), result.stderr);
});
