// Tests a task changes that were there before it. A rework from the human's answer or a bug fix often changes an older
// test (one that pins the old behaviour) rather than adding one. Such a test is the task's own: its RED changes it and it
// may fail until GREEN. pb reads which older test a scenario's test case means: the case says so (existing_test), its id is
// an older test's name, or its words name one ("the older test X", "the existing test X"). pb's own build, Rework 1 in
// T11w (2026-12-08), had no way to say it, and every RED that changed the older tests was refused.
import { declaresTest, isDefinedIn } from "./test-names.mjs";
import { fileAtCommit, headOf } from "./checkpoint.mjs";
import { failingIdsInTask } from "./handoffs.mjs";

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
    if (!texts.has(file)) texts.set(file, readAtBase(file) ?? null);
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
      // A name the file held before the task only as other text (a table row's label) is no older test: G:scenarios refuses it.
      const text = textOf(said.test_file);
      if (text !== null && declaresTest(text, said.test_function)) out.push({ test_case_id: testCase.test_case_id, test_file: said.test_file, test_function: said.test_function, said: true });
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

// Why a name is no test its file declared before the task, in plain words: the file was not there, the name is in it only
// as other text (a table row's label, a describe block, a comment), or it is not in it at all.
export function notATestWhy(text, file, name) {
  if (text === null || text === undefined) return `${file} was not there before the task`;
  if (isDefinedIn(text, name)) return `${file} holds ${name} only as other text (a table row's label, a describe block or a comment), not as a test of its own`;
  return `${file} declared no test ${name}`;
}

// One resolver for every check that compares a test of the task before the task with the test now: the "already in the
// file" check, the older-test checks of the placeholders step, a RED that changed nothing, a cut older test put back, and
// what the agents are shown. row: { test_file, test_function } with every declared rename applied (its name now).
// earlierNames: the names the task's earlier test lists gave the row; caseTest: its test case's existing_test, or null.
// Returns { older, now, why }: older, the first of the row's names the file declared as a test before the task (null when
// none, with why); now, the row's name when the file declares it now (null when the task took it out). A task that renames
// an older test (a behaviour flip: "is allowed" becomes "is denied") reaches it through the list's earlier name or the
// case's existing_test. Live, T12c2 Task 131 (2026-12-16): the checks read two different names and four rows stuck.
export function resolveTestName(row, { earlierNames = [], caseTest = null, textAtBase, textNow }) {
  const said = caseTest?.test_file === row.test_file && typeof caseTest?.test_function === "string" ? [caseTest.test_function] : [];
  const names = [...new Set([row.test_function, ...earlierNames, ...said])];
  const older = typeof textAtBase === "string" ? (names.find((name) => declaresTest(textAtBase, name)) ?? null) : null;
  const now = typeof textNow === "string" && declaresTest(textNow, row.test_function) ? row.test_function : null;
  return { older, now, why: older === null ? notATestWhy(textAtBase, row.test_file, row.test_function) : null };
}

// The commit before this task's first placeholders, so a re-run does not find its own placeholders there.
export function placeholdersBase({ root, ledger }) {
  const first = (ledger.checkpoints ?? []).find(({ step, base }) => step === "placeholders" && typeof base === "string");
  return first?.base ?? headOf(root);
}

// The failing tests the task hands the stage, worked out now: none pb's own existing_test check would refuse at its base.
// One it drops is no stop: it waits as a doubt for the human at publish (pb snapshot).
export function handedFailing(root, ledger) {
  const base = placeholdersBase({ root, ledger });
  const isTest = (id) => {
    const [file, ...name] = id.split("::");
    return resolveTestName({ test_file: file, test_function: name.join("::") }, { textAtBase: fileAtCommit(root, base, file) }).older !== null;
  };
  return failingIdsInTask(ledger.task, isTest);
}
