// A verb that takes free text or a structured value takes it from a file too (or stdin), so a value the Bash guard refuses
// inline ($ { \ ? * [, a JSON list of objects, a quote) still reaches pb as typed. The guard's refusal names that form.
import "./isolated-tmpdir.mjs";
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { FILE_FORMS, INPUT_DIR, TextInputRefused, literalWordsDenial, proposeLine, withFileForms } from "../../shared-node/file-forms.mjs";
import { USAGE } from "../../cli/pb.mjs";

const ROOT = "/repo";
const GENERATED = `[{"command":"node scripts/build-workflows.mjs","check":"node scripts/build-workflows.mjs --check","outputs":["workflows/*.js"]}]`;

// Files by absolute path; any other path is missing.
const io = (files = {}, stdin = "") => ({
  cwd: ROOT,
  root: ROOT,
  readFile: (path) => {
    if (!Object.hasOwn(files, path)) throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
    return files[path];
  },
  readStdin: () => stdin,
});

describe("a value from a file", () => {
  test("a config value file stands where the inline value would, as the file holds it", () => {
    const args = ["git-config.json", "generated", "--value-file", `${INPUT_DIR}/generated.json`, "--reason", "declare", "the", "generator"];

    const read = withFileForms("config propose", args, io({ [`${ROOT}/${INPUT_DIR}/generated.json`]: `${GENERATED}\n` }));

    assert.deepEqual(read, ["git-config.json", "generated", GENERATED, "--reason", "declare", "the", "generator"]);
  });

  test("- reads the value from stdin", () => {
    const read = withFileForms("config propose", ["git-config.json", "generated", "--value-file", "-", "--reason", "why"], io({}, GENERATED));

    assert.equal(read[2], GENERATED);
  });

  test("each free-text flag's file form becomes the flag with the file's words", () => {
    const cases = [
      ["config propose", ["test-config.json", "lint_commands", "[]", "--reason-file", "r.txt"], ["test-config.json", "lint_commands", "[]", "--reason", "it's {all} here?"]],
      ["question add", ["--new", "--text-file", "r.txt"], ["--new", "--text", "it's {all} here?"]],
      ["final-check", ["live", "--pass", "--note-file", "r.txt"], ["live", "--pass", "--note", "it's {all} here?"]],
      ["guidance record", ["--mode", "auto", "--kept", "1", "--dropped", "0", "--doubt-file", "r.txt"], ["--mode", "auto", "--kept", "1", "--dropped", "0", "--doubt", "it's {all} here?"]],
    ];
    for (const [verb, args, expected] of cases) {
      assert.deepEqual(withFileForms(verb, args, io({ [`${ROOT}/r.txt`]: "it's {all} here?\r\n" })), expected, verb);
    }
  });

  test("a relative path is read from the cwd", () => {
    const read = withFileForms("question add", ["--text-file", "q.txt"], { ...io({ [`${ROOT}/sub/q.txt`]: "why?" }), cwd: `${ROOT}/sub` });

    assert.deepEqual(read, ["--text", "why?"]);
  });

  test("a verb with no file form, or a call without one, keeps its words", () => {
    assert.deepEqual(withFileForms("status", ["--json"], io()), ["--json"]);
    assert.deepEqual(withFileForms("question add", ["--text", "plain"], io()), ["--text", "plain"]);
  });
});

describe("a file form pb refuses", () => {
  const refuses = (verb, args, files, pattern, stdin = "") => assert.throws(() => withFileForms(verb, args, io(files, stdin)), (e) => e instanceof TextInputRefused && pattern.test(e.message));

  test("a path outside the repo", () => {
    refuses("question add", ["--text-file", "/etc/passwd"], { "/etc/passwd": "x" }, /outside the repo/);
    refuses("question add", ["--text-file", "../outside.txt"], { "/outside.txt": "x" }, /outside the repo/);
  });

  test("a file that is not there", () => refuses("question add", ["--text-file", "gone.txt"], {}, /cannot be read/));

  test("an empty file or empty stdin", () => {
    refuses("question add", ["--text-file", "e.txt"], { [`${ROOT}/e.txt`]: "\n" }, /is empty/);
    refuses("config propose", ["git-config.json", "generated", "--value-file", "-", "--reason", "x"], {}, /stdin is empty/);
  });

  test("a flag with no path after it", () => refuses("final-check", ["live", "--pass", "--note-file"], {}, /--note-file needs a path/));

  test("stdin named twice", () => refuses("config propose", ["test-config.json", "k", "--value-file", "-", "--reason-file", "-"], {}, /only one/, "x"));
});

describe("a config proposal pb itself suggests", () => {
  test("a value with no single quote rides inline, in single quotes", () => {
    assert.equal(proposeLine({ file: "test-config.json", key: "lint_commands", value: ["npm run lint"], reason: "run the checks" }), `pb config propose test-config.json lint_commands '["npm run lint"]' --reason 'run the checks'`);
  });

  test("a value with a single quote goes in a file the session writes first", () => {
    const line = proposeLine({ file: "test-config.json", key: "lint_commands", value: ["eslint --ext '.ts' ."], reason: "run the checks" });

    assert.equal(line, `write ["eslint --ext '.ts' ."] with the Write tool to ${INPUT_DIR}/lint_commands.json, then run pb config propose test-config.json lint_commands --value-file ${INPUT_DIR}/lint_commands.json --reason 'run the checks'`);
  });
});

describe("the guard's refusal names the form to use instead", () => {
  test("a verb with a file form gets its own flags and where to write the file", () => {
    const reason = literalWordsDenial("config propose");

    assert.match(reason, /pb takes literal words/);
    assert.match(reason, /--value-file/);
    assert.match(reason, /--reason-file/);
    assert.match(reason, new RegExp(INPUT_DIR.replaceAll(".", "\\.")));
    assert.match(reason, /Write tool/);
    assert.match(reason, /single quotes/);
  });

  test("every verb with a file form is named by its own refusal", () => {
    for (const [verb, forms] of Object.entries(FILE_FORMS)) {
      for (const flag of Object.keys(forms)) assert.match(literalWordsDenial(verb), new RegExp(flag), verb);
    }
  });

  test("a call with no verb pb knows, or one with no free text, still names every file form", () => {
    for (const verb of [undefined, "human approve", "status"]) {
      const reason = literalWordsDenial(verb);
      for (const flag of Object.values(FILE_FORMS).flatMap(Object.keys)) assert.match(reason, new RegExp(flag), String(verb));
    }
  });

  // The human types these at the prompt, where no guard reads them but the shell still expands ? * [ in a bare word (zsh
  // refuses the line outright with "no matches found"): their usage shows the words single-quoted.
  test("each human verb that takes free words shows them single-quoted", () => {
    for (const verb of ["human approve", "human parked", "human answer", "human task", "human cut-test"]) {
      for (const placeholder of USAGE[verb].match(/<(?:your words|your answer|what to change|why|reason)>/g) ?? []) {
        assert.ok(USAGE[verb].includes(`'${placeholder}'`), `${verb}: ${placeholder}`);
      }
      assert.match(USAGE[verb], /'</, verb);
    }
  });

  test("each verb's usage line shows its file forms", () => {
    for (const [verb, forms] of Object.entries(FILE_FORMS)) {
      for (const flag of Object.keys(forms)) assert.match(USAGE[verb], new RegExp(flag), verb);
    }
  });
});
