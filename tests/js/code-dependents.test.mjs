import { test } from "node:test";
import assert from "node:assert/strict";

import { codeDependentTestFiles } from "../../shared-node/dependents.mjs";

// The test files a change to production code can break: those that import it (through other code or helpers) or name
// the file to run it. Traced by real imports, not by bare names: a module called "keys" is not used by every file that
// says "keys".
const tree = (texts) => ({ files: Object.keys(texts), readText: (path) => texts[path] ?? "" });
const isTestFile = (path) => /\.test\.mjs$|(^|\/)test_[^/]*\.py$/.test(path);
const reach = (changed, texts) => codeDependentTestFiles({ changed, ...tree(texts), isTestFile });

test("a test file that imports the changed module depends on it", () => {
  const found = reach(["shared-node/keys.mjs"], {
    "shared-node/keys.mjs": "",
    "tests/js/keys.test.mjs": 'import { parseKey } from "../../shared-node/keys.mjs";\n',
    "tests/js/other.test.mjs": 'const keys = Object.keys(x);\nimport "./harness.mjs";\n',
  });
  assert.deepEqual(found, { full: false, files: ["tests/js/keys.test.mjs"] });
});

test("a module that imports the changed one carries its tests along", () => {
  const found = reach(["shared-node/keys.mjs"], {
    "shared-node/keys.mjs": "",
    "cli/pb.mjs": 'import { parseKey } from "../shared-node/keys.mjs";\n',
    "tests/js/pb.test.mjs": 'const PB = join(ROOT, "cli", "pb.mjs");\n',
    "tests/js/unrelated.test.mjs": "",
  });
  assert.deepEqual(found.files, ["tests/js/pb.test.mjs"]);
});

test("a test helper that runs the changed file carries the tests that use the helper", () => {
  const found = reach(["cli/pb.mjs"], {
    "cli/pb.mjs": "",
    "tests/js/cli-repo-fixture.mjs": 'const PB = fileURLToPath(new URL("../../cli/pb.mjs", import.meta.url));\n',
    "tests/js/publish.test.mjs": 'import { repo } from "./cli-repo-fixture.mjs";\n',
    "tests/js/other.test.mjs": "",
  });
  assert.deepEqual(found.files, ["tests/js/publish.test.mjs"]);
});

test("a test file reached is not followed further: a list of test files is no dependent", () => {
  const found = reach(["cli/pb.mjs"], {
    "cli/pb.mjs": "",
    "tests/js/pb.test.mjs": 'spawn("node", ["cli/pb.mjs"]);\n',
    "tests/js_suite.py": 'SHARDS = ["pb.test.mjs", "other.test.mjs"]\n',
    "tests/test_js_suite.py": "from tests.js_suite import SHARDS\n",
  });
  assert.deepEqual(found.files, ["tests/js/pb.test.mjs"]);
});

test("a python module is found by its dotted import, absolute or relative", () => {
  const found = reach(["app/cart/pricing.py"], {
    "app/cart/pricing.py": "",
    "app/cart/checkout.py": "from .pricing import total\n",
    "tests/test_pricing.py": "from app.cart.pricing import total\n",
    "tests/test_checkout.py": "import app.cart.checkout\n",
    "tests/test_other.py": "pricing = 3\n",
  });
  assert.deepEqual(found.files, ["tests/test_checkout.py", "tests/test_pricing.py"]);
});

test("a python package's from-import of a submodule counts", () => {
  const found = reach(["app/cart/pricing.py"], {
    "app/cart/pricing.py": "",
    "tests/test_pricing.py": "from app.cart import pricing\n",
  });
  assert.deepEqual(found.files, ["tests/test_pricing.py"]);
});

test("an import with no extension resolves like node and bundlers do", () => {
  const found = reach(["src/lib/cart.ts"], {
    "src/lib/cart.ts": "",
    "src/lib/index.ts": 'export * from "./cart";\n',
    "src/lib/cart.test.mjs": 'import { total } from "./index";\n',
  });
  assert.deepEqual(found.files, ["src/lib/cart.test.mjs"]);
});

test("a changed test file runs itself", () => {
  assert.deepEqual(reach(["tests/js/tap.test.mjs"], { "tests/js/tap.test.mjs": "" }).files, ["tests/js/tap.test.mjs"]);
});

test("a changed file pb cannot trace (no import syntax it reads) falls back to tests that name its module", () => {
  const found = reach(["lib/cart.rb"], {
    "lib/cart.rb": "",
    "spec/cart.test.mjs": 'require_relative "../lib/cart"\n',
    "spec/other.test.mjs": "",
  });
  assert.deepEqual(found.files, ["spec/cart.test.mjs"]);
});

test("setup pb cannot trace runs the full suite", () => {
  const found = reach(["package.json"], { "package.json": "{}" });
  assert.equal(found.full, true);
  assert.match(found.why, /package\.json/);
});

test("a change nothing reaches runs no test file", () => {
  assert.deepEqual(reach(["docs/readme.md"], { "docs/readme.md": "", "tests/js/a.test.mjs": "" }), { full: false, files: [] });
});

// A file that only mentions the changed one in a comment does not use it (mod/published.ts says "pb.mjs" in a comment,
// which carried every mod test along with a change to cli/pb.mjs, 2026-12-05).
test("a mention in a comment is no use of the changed file", () => {
  const found = reach(["cli/pb.mjs"], {
    "cli/pb.mjs": "",
    "mod/published.ts": "// A shell command that runs pb publish (`node .../pb.mjs publish`)\n/* see ../cli/pb.mjs */\nexport const x = 1;\n",
    "mod/published.test.tsx": 'import { x } from "./published.ts";\n',
    "tests/test_tool.py": "# runs cli/pb.mjs by hand\ndef test_x():\n    pass\n",
  });
  assert.deepEqual(found.files, []);
});

test("code after a string holding // or # is still read", () => {
  const found = reach(["cli/pb.mjs"], {
    "cli/pb.mjs": "",
    "tests/js/url.test.mjs": 'const url = "https://example.com/#top"; const PB = join(ROOT, "cli", "pb.mjs");\n',
    "tests/test_url.py": 'URL = "https://example.com/#x"\nPB = ROOT / "cli" / "pb.mjs"\n',
  });
  assert.deepEqual(found.files, ["tests/js/url.test.mjs", "tests/test_url.py"]);
});

// A bare `from x import y` ends with its line: the names ran on into the next line, so an import right after it was hidden
// (found while marking tests/test_js_suite.py's wrappers, 2026-12-08).
test("a Python import right after another from-import is seen", () => {
  const found = reach(["pkg/widget.py"], {
    "pkg/widget.py": "",
    "tests/test_widget.py": "from pathlib import Path\nfrom pkg.widget import thing\n",
    "tests/test_multi.py": "from pkg import (\n    other,\n    widget,\n)\n",
  });
  assert.deepEqual(found.files, ["tests/test_multi.py", "tests/test_widget.py"]);
});
