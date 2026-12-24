// Every command a stage hands the runner is auto-allowed by the gate in the exact form the stage emits, and near-miss
// forms are not. The commands are read from the stage sources and the built workflows, so a new command shape fails here
// until it has a row in FORMS.
import "./isolated-tmpdir.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { checkCall } from "../../shared-node/gate-rules.mjs";
import { checkpointVerbSteps, keyFitsStep, stepRoles } from "../../shared-node/checkpoint.mjs";
import { buildKey } from "../../shared-node/keys.mjs";
import { writeLedger } from "../../shared-node/ledger.mjs";
import { STAGE_STOP_REASONS } from "../../shared-node/stop-codes.mjs";
import { PLUGIN_ROOT } from "../../shared-node/stage-calls.mjs";
import { shellWord } from "../../shared-node/shell-word.mjs";
import { VERB_CLASSES } from "../../shared-node/verbs.mjs";
import { baseLedger } from "./ledger-fixture.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const ALLOWED = "Runner CLI command, auto-allowed by the Pairing Buddy gate.";
const SLOT = "${}";
const dirs = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

// ---------- reading the commands the stages emit ----------

function sourceFiles() {
  const listed = (dir, ext) => readdirSync(join(ROOT, dir), { recursive: true }).filter((name) => name.endsWith(ext)).map((name) => join(ROOT, dir, name));
  return [...listed("workflows-src", ".mjs"), ...listed("workflows", ".js")];
}

// The string literals of a source, with each ${...} of a template literal as one slot. Nested braces and quotes inside a
// slot are skipped whole.
function literals(text) {
  const found = [];
  for (let i = 0; i < text.length; i += 1) {
    const quote = text[i];
    if (quote === "/" && text[i + 1] === "/") {
      i = text.indexOf("\n", i);
      if (i === -1) break;
      continue;
    }
    if (quote !== "'" && quote !== '"' && quote !== "`") continue;
    let out = "";
    let j = i + 1;
    while (j < text.length && text[j] !== quote && !(quote !== "`" && text[j] === "\n")) {
      if (text[j] === "\\") {
        out += text[j + 1];
        j += 2;
      } else if (quote === "`" && text[j] === "$" && text[j + 1] === "{") {
        let depth = 1;
        j += 2;
        while (j < text.length && depth > 0) {
          if (text[j] === "{") depth += 1;
          else if (text[j] === "}") depth -= 1;
          j += 1;
        }
        out += SLOT;
      } else {
        out += text[j];
        j += 1;
      }
    }
    // An object key ({ test: ..., "test": ...}) names a field, not a command.
    const before = text.slice(0, i).trimEnd().at(-1);
    const afterText = text.slice(j + 1).trimStart()[0];
    if (!((before === "{" || before === ",") && afterText === ":")) found.push(out);
    i = j;
  }
  return found;
}

const RUNNER_VERBS = VERB_CLASSES.runner;
const isRunnerLine = (literal) => RUNNER_VERBS.some((verb) => literal === verb || literal.startsWith(`${verb} `));

function emittedForms() {
  const forms = new Map();
  for (const file of sourceFiles()) {
    for (const literal of literals(readFileSync(file, "utf8"))) {
      if (!isRunnerLine(literal)) continue;
      if (!forms.has(literal)) forms.set(literal, new Set());
      forms.get(literal).add(file.slice(ROOT.length));
    }
  }
  return forms;
}

// ---------- the forms, with the commands each stands for ----------

const keyFor = (stage, role, item, round = 1) => buildKey({ stage, role, item, round, attempt: 1 });
const STEP_ITEMS = { red: "t1", green: "t1", refactor: "t1", "refactor-step": "s1", "spike-unit": "u1", fix: "g1" };
function stepKey(step) {
  const item = STEP_ITEMS[step] ?? null;
  const key = keyFor("code-tdd", stepRoles(step)[0], item, step === "fix" ? 2 : 1);
  assert.ok(keyFitsStep(step, key), `the sample key ${key} fits the ${step} step`);
  return key;
}
const checkpoint = (step) => `checkpoint --step ${step} --from ${stepKey(step)}`;
const FIX_KEY = keyFor("code-safety-net", "fix", "g1", 2);
const PLACEHOLDERS_KEY = keyFor("code-tdd", "create-test-placeholders", null);
const STOPS = Object.keys(STAGE_STOP_REASONS);

// Each form the stages emit: what it stands for (allowed) and forms one step off it (never allowed).
const plain = (line) => ({ allowed: [line], denied: [`${line} x`, `${line}  `, `${line};true`] });
const FORMS = {
  "test --full": plain("test --full"),
  "test --baseline": plain("test --baseline"),
  "pr lint": plain("pr lint"),
  "spike state": plain("spike state"),
  "spike write": plain("spike write"),
  "refactor state": plain("refactor state"),
  "tdd state": plain("tdd state"),
  "tdd recheck": plain("tdd recheck"),
  "stage finish": plain("stage finish"),
  "stage back": plain("stage back"),
  snapshot: plain("snapshot"),
  "stage stop step-failed": plain("stage stop step-failed"),
  "stage stop ${}": { allowed: STOPS.map((reason) => `stage stop ${reason}`), denied: ["stage stop", "stage stop nonsense", "stage stop step-failed x"] },
  "tdd skip ${}": { allowed: ["tdd skip t1", "tdd skip t12", "tdd skip a_b-c"], denied: ["tdd skip", "tdd skip t1 t2", "tdd skip T1", "tdd skip -t1", "tdd skip $(id)", "tdd skip t1;true", "tdd skip  t1"] },
  "snapshot --cycle ${}": { allowed: ["snapshot --cycle t1", "snapshot --cycle t12"], denied: ["snapshot --cycle", "snapshot --cycle t1 t2", "snapshot --cycles t1", "snapshot --cycle ../t1", "snapshot --cycle $(id)", "snapshot t1"] },
  "tdd carry ${}": { allowed: [`tdd carry ${PLACEHOLDERS_KEY}`], denied: ["tdd carry", `tdd carry ${keyFor("code-tdd", "implement-tests", "t1")}`] },
  "checkpoint --step ${} --from ${}": { allowed: ["placeholders", "red", "green", "refactor", "mend"].map(checkpoint), denied: ["checkpoint --step red --from x", `checkpoint --step red --from ${PLACEHOLDERS_KEY}`] },
  "checkpoint --step config --from ${}": { allowed: [checkpoint("config")], denied: [`checkpoint --step config --from ${PLACEHOLDERS_KEY}`] },
  "checkpoint --step cut --from ${}": { allowed: [checkpoint("cut")], denied: [`${checkpoint("cut")} x`] },
  "checkpoint --step docs --from ${}": { allowed: [checkpoint("docs")], denied: [`checkpoint --step docs --from ${FIX_KEY}`] },
  "checkpoint --step refactor-step --from ${}": { allowed: [checkpoint("refactor-step")], denied: [`checkpoint --step refactor-step --from ${keyFor("code-tdd", stepRoles("refactor-step")[0], null)}`] },
  "checkpoint --step spike-unit --from ${}": { allowed: [checkpoint("spike-unit")], denied: ["checkpoint --step spike-unit"] },
  "checkpoint --step fix --from ${}": { allowed: [checkpoint("fix")], denied: [`checkpoint --step fix --from ${PLACEHOLDERS_KEY}`] },
  "rollback ${}${}--from ${}": {
    allowed: ["", "--artifact ", "--unjudged ", "--artifact --unjudged "].map((flags) => `rollback ${flags}--from ${FIX_KEY}`),
    denied: [`rollback --from ${PLACEHOLDERS_KEY}`, `rollback --unjudged --artifact --from ${FIX_KEY}`, "rollback"],
  },
};

// Verbs no stage runs without their arguments: the bare word is never a command the runner is handed.
const BARE_NEVER_EMITTED = ["test", "checkpoint", "tdd skip", "tdd carry", "stage stop", "rollback", "artifact check"];

// ---------- the gate's decision ----------

function runRoot() {
  const root = mkdtempSync(join(tmpdir(), "pb-runner-forms-"));
  dirs.push(root);
  mkdirSync(join(root, ".pairingbuddy", "run", "task"), { recursive: true });
  writeLedger(join(root, ".pairingbuddy", "run", "task", "ledger.json"), {
    ...baseLedger(),
    policy: { mode: "", source: "" },
    stage: { name: "code-tdd", status: "active", runId: "wf_1", attempt: 1 },
    stages: [{ name: "code-tdd", status: "active" }],
  });
  return root;
}

// The gate matches the pb path under the plugin root it resolves (CLAUDE_PLUGIN_ROOT when set), so the commands use it too.
const pbCommand = (words) => `node ${shellWord(join(PLUGIN_ROOT, "cli", "pb.mjs"))} ${words}`;

function decision(root, words) {
  const payload = { session_id: "s1", cwd: root, tool_name: "Bash", permission_mode: "default", agent_id: "a1", agent_type: "pairingbuddy:runner", tool_input: { command: pbCommand(words) } };
  try {
    return checkCall({ runRoots: [root], sessionRoot: null, payload, targets: [], canonicalPath: (path) => path });
  } catch (error) {
    return `denied: ${error.message}`;
  }
}

// ---------- tests ----------

test("every runner command form a stage emits has a row in the table", () => {
  const emitted = emittedForms();
  assert.ok(emitted.size >= 10, `the reader found the stages' commands (${emitted.size})`);
  const missing = [...emitted].filter(([form]) => !Object.hasOwn(FORMS, form)).map(([form, files]) => `${form} (${[...files].join(", ")})`);
  assert.deepEqual(missing, [], "each emitted form has a row; add it to FORMS with the commands it stands for");
});

test("the built workflows emit the same runner command forms as their sources", () => {
  const bySide = { src: new Set(), built: new Set() };
  for (const [form, files] of emittedForms()) {
    for (const file of files) bySide[file.startsWith("workflows-src") ? "src" : "built"].add(form);
  }
  assert.deepEqual([...bySide.built].sort(), [...bySide.src].sort());
});

test("every emitted runner command is auto-allowed by the gate", () => {
  const root = runRoot();
  const refused = [];
  for (const form of emittedForms().keys()) {
    for (const words of FORMS[form]?.allowed ?? []) {
      const got = decision(root, words);
      if (got !== ALLOWED) refused.push(`${words} -> ${got}`);
    }
  }
  assert.deepEqual(refused, []);
});

test("near-miss runner commands are not auto-allowed", () => {
  const root = runRoot();
  const allowed = [];
  for (const { denied } of [...Object.values(FORMS), { denied: BARE_NEVER_EMITTED }]) {
    for (const words of denied) if (decision(root, words) === ALLOWED) allowed.push(words);
  }
  assert.deepEqual(allowed, []);
});
