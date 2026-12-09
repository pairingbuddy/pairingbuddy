// Tests a task changes that were there before it. A rework from the human's answer or a bug fix often changes an older
// test (one that pins the old behaviour) rather than adding one. Such a test is the task's own: its RED changes it and it
// may fail until GREEN. pb reads which older test a scenario's test case means: the case says so (existing_test), its id is
// an older test's name, or its words name one ("the older test X", "the existing test X"). pb's own build, Rework 1 in
// T11w (2026-12-08), had no way to say it, and every RED that changed the older tests was refused.
import { declaresTest } from "./test-names.mjs";

// The words that name an older test in a test case's description: "the older test first-use-writes-d21-defaults".
const NAMED = /\b(?:older|existing|earlier|current|old)\s+tests?\s+[`"']?([A-Za-z_][\w.-]*\w)/gi;

// The names a test case may mean by an older test: its id, and each name its words give one ("the older test X").
const namesOf = (testCase) => [...new Set([testCase.test_case_id, ...[...String(testCase.description ?? "").matchAll(NAMED)].map(([, name]) => name.replace(/[.:]+$/, ""))].filter((name) => typeof name === "string" && name !== ""))];

// Every name any test case may mean, so a caller can narrow the files to read to those that hold one.
export const namesOfCases = (cases) => [...new Set(cases.flatMap((testCase) => [...namesOf(testCase), ...(typeof testCase.existing_test?.test_function === "string" ? [testCase.existing_test.test_function] : [])]))];

// cases: the scenarios' test cases. testFiles: the repo's test files. readAtBase(file): the file's text before the task,
// or null. Returns [{ test_case_id, test_file, test_function, said }], said true when the case named the test itself. A
// name no test file declares, or one more than one file declares, maps to nothing: the placeholders step decides.
export function existingTestsOfCases(cases, { testFiles, readAtBase }) {
  const texts = new Map();
  const textOf = (file) => {
    if (!texts.has(file)) texts.set(file, readAtBase(file));
    return texts.get(file);
  };
  const declaring = (name) => testFiles.filter((file) => {
    const text = textOf(file);
    return text !== null && declaresTest(text, name);
  });
  const out = [];
  for (const testCase of cases) {
    const said = testCase.existing_test;
    if (typeof said?.test_file === "string" && typeof said?.test_function === "string") {
      out.push({ test_case_id: testCase.test_case_id, test_file: said.test_file, test_function: said.test_function, said: true });
      continue;
    }
    for (const name of namesOf(testCase)) {
      const files = declaring(name);
      if (files.length !== 1) continue;
      out.push({ test_case_id: testCase.test_case_id, test_file: files[0], test_function: name, said: false });
      break;
    }
  }
  return out;
}
