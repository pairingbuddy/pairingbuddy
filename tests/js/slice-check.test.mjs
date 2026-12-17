// The check on the decomposer's slices (shared-node/slice-check.mjs). A planning run sliced a nightly report export by
// code change ("logger cleanup", "totals + migration", "spike") instead of by what the human could run at each slice's
// end. Every slice states its demo (what the human can run, see or use that they could not before) and its entry point
// (how it is run); a slice whose name or demo is code work, a layer or a spike, or whose entry point is only the tests, is
// flagged.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { sliceProblems } from "../../shared-node/slice-check.mjs";

const slice = (fields = {}) => ({
  id: "TB1",
  name: "Export to a local file",
  goal: "The export command writes the full report file from the local database",
  demo: "Run the export against my local database and open the report file it writes",
  entry_point: "report-export --out nightly.csv",
  verification: "Run report-export against the seeded database and compare the file with the expected rows",
  depends_on: [],
  tasks_summary: ["Read the report rows", "Write them as a file"],
  ...fields,
});
const doc = (...slices) => ({ tracer_bullets: slices });

describe("the slice check", () => {
  test("slices that each say what the human runs, and how, pass", () => {
    const widen = slice({ id: "TB2", name: "Nightly export in staging", demo: "See last night's report file in the shared staging folder", entry_point: "the nightly export job in staging" });

    assert.deepEqual(sliceProblems(doc(slice(), widen)), []);
  });

  test("a file with no slice list, or an empty one, is a problem", () => {
    assert.equal(sliceProblems({}).length, 1);
    assert.equal(sliceProblems(null).length, 1);
    assert.match(sliceProblems(doc())[0], /no slices/);
  });

  test("a slice with no demo, or a blank one, is a problem naming the slice", () => {
    const { demo, ...noDemo } = slice();

    for (const bad of [noDemo, slice({ demo: "  " })]) {
      const problems = sliceProblems(doc(bad));
      assert.equal(problems.length, 1, problems.join("; "));
      assert.match(problems[0], /TB1: Export to a local file has no demo/);
    }
  });

  test("a slice with no entry point, or a blank one, is a problem naming the slice", () => {
    const { entry_point, ...noEntry } = slice();

    for (const bad of [noEntry, slice({ entry_point: "" })]) {
      const problems = sliceProblems(doc(bad));
      assert.equal(problems.length, 1, problems.join("; "));
      assert.match(problems[0], /TB1: Export to a local file has no entry point/);
    }
  });

  // The family: each way a slice can be a code change in disguise, in its name or in its demo.
  for (const [where, fields, word] of [
    ["name", { name: "Logger cleanup" }, "cleanup"],
    ["name", { name: "Log fix" }, "log fix"],
    ["name", { name: "Totals + migration" }, "migration"],
    ["name", { name: "Refactor the report writer" }, "refactor"],
    ["demo", { demo: "The schema has the new columns" }, "schema"],
    ["name", { name: "Data layer" }, "layer"],
    ["demo", { demo: "All the models exist" }, "models"],
    ["name", { name: "Scaffolding" }, "scaffolding"],
    ["demo", { demo: "The logging is cleaned up" }, "logging"],
  ]) {
    test(`a slice whose ${where} names code work (${word}) is flagged`, () => {
      const problems = sliceProblems(doc(slice(fields)));

      assert.equal(problems.length, 1, problems.join("; "));
      assert.match(problems[0], new RegExp(`names code work \\(${word}\\)`, "i"));
    });
  }

  test("a spike on its own is flagged: it is a task inside the slice that needs its answer", () => {
    const problems = sliceProblems(doc(slice({ name: "Spike" })));

    assert.equal(problems.length, 1, problems.join("; "));
    assert.match(problems[0], /a spike is a task inside the slice/);
  });

  test("an entry point that only runs the tests is flagged: the slice runs the real path", () => {
    for (const entry_point of ["run the unit tests", "pytest tests/", "node --test", "the test suite"]) {
      const problems = sliceProblems(doc(slice({ entry_point })));
      assert.equal(problems.length, 1, `${entry_point}: ${problems.join("; ")}`);
      assert.match(problems[0], /only runs the tests/);
    }
  });

  test("user words that look like code words pass: a table on a page, columns in a file, an API call", () => {
    const fields = { name: "Report table on the page", demo: "Open the reports page and see a table with the name and total columns", entry_point: "GET /reports/nightly" };

    assert.deepEqual(sliceProblems(doc(slice(fields))), []);
  });
});
