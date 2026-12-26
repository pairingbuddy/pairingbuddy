// A placeholder test is never an implemented one, whatever a run made of it. Live (2026-12-25): a build pass spent 77
// agents and ended with the task's two key tests still the placeholder create-test-placeholders wrote, under a skip guard,
// so the suite was green and only a review lens saw it. pb reads the test's own lines (testBlockOf) and names why it is
// still a placeholder: the not-implemented body, a todo or skip, an empty body, or assertions that are always true.
// RED, the build's finish and the task's end read this one rule. Pure: text in, words out.
import { testBlockOf } from "./test-names.mjs";

// The body create-test-placeholders writes: it only fails with a not-implemented message, in each language's form.
const WORDS = "(?:not\\s+implemented|todo|placeholder)";
const PLACEHOLDER_BODY = [
  new RegExp(`\\bthrow\\s+new\\s+Error\\(\\s*["'\`]\\s*${WORDS}`, "i"),
  /\braise\s+NotImplementedError\b/,
  new RegExp(`\\b(?:pytest\\.fail|self\\.fail|assert\\.fail|fail)\\(\\s*["'\`]\\s*${WORDS}`, "i"),
  new RegExp(`\\bassert\\s+False\\s*,\\s*["']\\s*${WORDS}`, "i"),
  new RegExp(`\\bt\\.(?:Fatal|Fatalf|Error|Errorf)\\(\\s*"\\s*${WORDS}`, "i"),
  /\b(?:todo|unimplemented)!\s*\(/,
];

// A skip in the test's own lines: its header's modifier, a decorator above it, or a skip call in its body.
const SKIP_HEADER = /^\s*(?:test|it)\.skip\s*\(/;
const TODO_HEADER = /^\s*(?:test|it)\.todo\s*\(/;
const SKIP_DECORATOR = /^@(?:pytest\.mark\.(?:skip|xfail)\b|unittest\.skip\b|unittest\.expectedFailure\b)/;
const SKIP_CALL = /^(?:pytest\.skip|self\.skipTest|t\.Skip(?:f|Now)?)\(/;

// An assertion that holds whatever the code does.
const ALWAYS_TRUE = [
  /^expect\(\s*(true|\d+|"[^"]*"|'[^']*')\s*\)\.(?:toBe|toEqual|toStrictEqual)\(\s*\1\s*\);?$/,
  /^expect\(\s*true\s*\)\.toBeTruthy\(\s*\);?$/,
  /^assert(?:\.ok)?\(\s*true\s*\);?$/,
  /^assert\s+True$/,
  /^assert\s+(\d+)\s*==\s*\1$/,
  /^self\.assertTrue\(\s*True\s*\)$/,
];

// What carries no behaviour: blank lines, comments, a pass, closing brackets.
const NOTHING = /^(?:$|\/\/|#|\/\*|\*|pass$|\.\.\.$|[)}\];,\s]+$)/;

const codeOf = (lines) => lines.map((line) => line.trim()).filter((line) => !NOTHING.test(line));

// The decorators right above the test's header (Python), in order.
function decoratorsAbove(text, header) {
  const lines = String(text).split("\n");
  const at = lines.indexOf(header);
  const found = [];
  for (let i = at - 1; i >= 0 && lines[i].trim().startsWith("@"); i -= 1) found.push(lines[i].trim());
  return found;
}

// Why the test named testFunction in text is still a placeholder, or null when it is a real test or the text declares no
// such test (pb then judges it by its run alone).
export function placeholderReason(text, testFunction) {
  if (typeof text !== "string") return null;
  const block = testBlockOf(text, testFunction);
  if (block === null) return null;
  const [header, ...body] = block.replace(/\n$/, "").split("\n");
  if (TODO_HEADER.test(header)) return "it is a todo test, which runs nothing";
  if (SKIP_HEADER.test(header) || decoratorsAbove(text, header).some((line) => SKIP_DECORATOR.test(line))) return "it is marked skip, so it runs nothing";
  const code = codeOf(body);
  if (PLACEHOLDER_BODY.some((pattern) => pattern.test(block))) return "its body is still the placeholder (it only fails as not implemented), which checks no behaviour";
  if (code.some((line) => SKIP_CALL.test(line))) return "its body skips it, so it runs nothing";
  // A header that holds its whole test on one line (it("x", () => {});) has nothing after its opening.
  const opening = (header.match(/=>\s*\{(.*)$/) ?? header.match(/function\s*\w*\s*\([^)]*\)\s*\{(.*)$/) ?? header.match(/\)\s*(?:->\s*[^:]+)?:(.*)$/))?.[1] ?? "";
  const inline = codeOf([opening]);
  const lines = [...inline, ...code];
  if (lines.length === 0) return "it asserts nothing about the code: its body is empty";
  if (lines.every((line) => ALWAYS_TRUE.some((pattern) => pattern.test(line)))) return "it asserts nothing about the code: its only assertions are always true";
  return null;
}
