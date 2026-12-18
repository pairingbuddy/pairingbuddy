// Which test files a change reaches, by a cheap rule that reads no file: a step inside the build runs these, not the whole
// suite (human, 2026-12-17). A test file the step or the task touched is reached; a changed source file reaches the test
// files named for it (test_user.py, user_test.go, user.test.ts, UserTest.java, user_spec.rb for user.py, user.go, ...) and
// those the project's related_tests maps it to. A changed code file that reaches none is unmapped, so the caller can say
// so. Pure.
import { matchesGlob } from "./glob-match.mjs";

// Files no test checks by name: prose, data and config. A change to one reaches only the tests mapped to it.
const NOT_CODE = /\.(?:md|mdx|markdown|rst|txt|adoc|json|ya?ml|toml|ini|cfg|lock|csv|svg|png|jpe?g|gif|ico|html?|css)$/i;
export const isCodeFile = (path) => !NOT_CODE.test(path);

const baseName = (path) => path.slice(path.lastIndexOf("/") + 1);
const dirName = (path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
// A file's name without its last extension: user.py -> user, user.test.ts -> user.test.
const withoutExtension = (name) => (name.includes(".") && !name.startsWith(".") ? name.slice(0, name.lastIndexOf(".")) : name);

export const stemOf = (path) => withoutExtension(baseName(path)).toLowerCase();

// What a test file is named for: its name without the extension and the marks test runners use.
const TEST_MARKS = [/^tests?[_-]/i, /[._-](?:test|tests|spec|specs)$/i, /(?<=[a-z0-9])(?:Tests?|Spec)$/];
export function testSubject(path) {
  const stem = withoutExtension(baseName(path));
  return TEST_MARKS.reduce((name, mark) => name.replace(mark, ""), stem).toLowerCase();
}

// A test file, by its name or a folder it sits in, never by the configured test directories: tests often sit beside the
// code, and then the test directories are the source folders (live, 2026-12-18: 12 code files changed and pb saw none).
const TEST_FOLDER = /(?:^|\/)(?:tests?|__tests__|spec)\//;
export const isTestPath = (path) => TEST_FOLDER.test(path) || TEST_MARKS.some((mark) => mark.test(withoutExtension(baseName(path))));

// The folders before a glob's first wildcard: lib/**/*.rb -> lib/.
const fixedPrefix = (glob) => {
  const wild = glob.search(/[*?[]/);
  const head = wild === -1 ? glob : glob.slice(0, wild);
  return head.includes("/") ? head.slice(0, head.lastIndexOf("/") + 1) : "";
};

// The test globs a related_tests entry gives a source: {stem} its name without extension, {dir} its folder below the
// source glob's fixed leading folders.
function mappedGlobs(related, source) {
  return related
    .filter((entry) => matchesGlob(entry.source, source))
    .flatMap((entry) => {
      const prefix = fixedPrefix(entry.source);
      const folder = dirName(source);
      const dir = prefix !== "" && `${folder}/`.startsWith(prefix) ? folder.slice(prefix.length) : folder;
      return entry.tests.map((glob) => glob.replaceAll("{stem}", withoutExtension(baseName(source))).replaceAll("{dir}", dir).replace(/\/{2,}/g, "/").replace(/^\//, ""));
    });
}

// changed: the files the step changed; touched: the files the task changed before it; repoFiles: the files there now;
// isTest: whether a runner counts a file as its test; related: the project's related_tests, already checked.
// Returns { files, unmapped }: the test files to run, sorted, and the changed code files that reach none.
export function relatedTestFiles({ changed, touched, repoFiles, isTest, related = [] }) {
  const present = new Set(repoFiles);
  const tests = repoFiles.filter(isTest);
  const files = new Set([...touched, ...changed].filter((path) => present.has(path) && isTest(path)));
  const unmapped = [];
  for (const source of changed.filter((path) => !isTest(path))) {
    const subject = stemOf(source);
    const globs = mappedGlobs(related, source);
    const reached = tests.filter((test) => testSubject(test) === subject || globs.some((glob) => matchesGlob(glob, test)));
    reached.forEach((test) => files.add(test));
    if (reached.length === 0 && isCodeFile(source) && present.has(source)) unmapped.push(source);
  }
  return { files: [...files].sort(), unmapped };
}
