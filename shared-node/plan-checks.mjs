// A plan task's explicit verification and smoke steps, never dropped (live, a refactoring task said "Run S1, S2 and S6"
// and no stage owned it). pb reads them from the task's own words, whatever the task type: a step that runs one of the
// project's configured commands is a final check pb runs unattended before the draft; a live smoke run (it calls the
// model, so it costs money) or any other step pb cannot run unattended is an open check, carried to the plan's final
// verification task and to the draft's How to test locally, so the human sees it at the end. Pure: plan text in, text out.
import { parsePlan } from "./plan.mjs";
import { withTaskLine } from "./plan-text.mjs";

const SMOKE = /\bsmoke\b/i;
const VERIFY_VERB = /\b(?:run|runs|verify|verified|check|confirm|test)\b/i;
// "run S1, S2 and S6", "run S1 to S3": the smoke runs a plan names by number.
const RUN_LIST = /\brun\s+(S\d+(?:\s*(?:,|and|&|or|to|through|-)\s*S\d+)*)/gi;
const S_ID = /\bS(\d+)\b/g;
const RANGE = /\bS(\d+)\s*(?:to|through|-)\s*S(\d+)\b/gi;
const BACKTICKED = /`([^`\n]+)`/g;

const LIVE_WHY = "a live smoke run calls the model and costs money, so pb does not run it unattended";
const UNCONFIGURED_WHY = "it is not one of the project's configured commands, so pb does not run it unattended";

// The S numbers a piece of text names, ranges spread out, in order and once each.
function sIds(text) {
  const ids = [];
  for (const [, from, to] of text.matchAll(RANGE)) for (let n = Number(from); n <= Number(to) && n - Number(from) < 50; n += 1) ids.push(`S${n}`);
  for (const [, n] of text.matchAll(S_ID)) ids.push(`S${n}`);
  return [...new Set(ids)].sort((a, b) => text.search(new RegExp(`\\b${a}\\b`)) - text.search(new RegExp(`\\b${b}\\b`)));
}

const stepLine = (line) => line.replace(/^\s*(?:[-*+]|\d+\.)\s+/, "").trim();
const isConfigured = (command, configured) => configured.some((known) => typeof known === "string" && known.trim() !== "" && (command === known.trim() || command.startsWith(`${known.trim()} `)));

// The task's explicit verification steps as final checks ({ id, description, command?, why?, person?, live? }), in the
// order the task gives them. configured: the project's configured checks pb may run unattended (its acceptance
// commands); covered: the commands pb's own task end already runs (the test runners, lint and fix), so a step that runs
// one of them is no check of its own.
export function planChecksOf(text, { configured = [], covered = [] } = {}) {
  const checks = [];
  const seen = new Set();
  const add = (check) => {
    if (seen.has(check.id)) return;
    seen.add(check.id);
    checks.push(check);
  };
  for (const raw of String(text ?? "").split("\n")) {
    const line = stepLine(raw);
    if (line === "") continue;
    const named = [...line.matchAll(RUN_LIST)].flatMap(([, list]) => sIds(list));
    const ids = SMOKE.test(line) ? sIds(line) : named;
    for (const id of ids) add({ id, description: `Run ${id} (a live smoke run the plan task names)`, why: LIVE_WHY, person: true, live: true });
    if (ids.length > 0) continue;
    if (SMOKE.test(line) && VERIFY_VERB.test(line)) {
      add({ id: `smoke-${checks.length + 1}`, description: line, why: LIVE_WHY, person: true, live: true });
      continue;
    }
    if (!VERIFY_VERB.test(line)) continue;
    for (const [, command] of line.matchAll(BACKTICKED)) {
      const run = command.trim();
      if (!/\s/.test(run) && !run.startsWith("./")) continue; // a lone name in backticks is a word, not a command
      if (isConfigured(run, covered)) continue;
      add(isConfigured(run, configured) ? { id: `check-${checks.length + 1}`, description: line, command: run } : { id: `check-${checks.length + 1}`, description: line, command: run, why: UNCONFIGURED_WHY, person: true });
    }
  }
  return checks;
}

// A task's final checks: the ones its scenarios named (none for a refactoring, which has no scenarios), then the
// verification steps its own text names (planChecksOf) that the scenarios do not already hold, by id or command.
export function taskFinalChecks(scenarioChecks, taskText, options = {}) {
  const held = scenarioChecks.map(({ id, description, command }) => `${id ?? ""} ${description ?? ""} ${command ?? ""}`).join("\n");
  const fromPlan = planChecksOf(taskText, options).filter(({ id, command }) => !new RegExp(`\\b${id}\\b`).test(held) && !(command && held.includes(command)));
  return [...scenarioChecks, ...fromPlan];
}

// Whether a final check is a live run pb never starts unattended: one the plan named as a smoke run, or whose words are a
// smoke run, whatever command it was given.
export const isLiveCheck = (check) => check?.live === true || SMOKE.test(`${check?.description ?? ""} ${check?.command ?? ""}`);

const VERIFICATION_TITLE = /verif/i;
export const openCheckLine = ({ task, description }) => `Open check from "${task}": ${description}. pb did not run it unattended: run it in this verification.`;

// The plan text with each open check ({ task, description }) written once into the plan's final verification task (its
// last task, unticked, a [HUMAN] task or one titled for verification), so the human runs it there. Null when the plan
// has no such task: the draft's How to test locally still lists the checks.
export function withOpenChecks(text, open) {
  const last = parsePlan(text).units.flatMap(({ tasks }) => tasks).at(-1);
  if (last === undefined || last.checked || !(last.human || VERIFICATION_TITLE.test(last.title))) return null;
  let current = text;
  for (const check of open) {
    const line = openCheckLine(check);
    if (current.includes(line)) continue;
    current = withTaskLine(current, last.title, line) ?? current;
  }
  return current;
}

// Main is never broken: nothing reaches the main branch or a shared environment until the new work is at feature parity
// with what main already does. Every task is built and proven on its own (stacked) branch; the one staging run is the
// plan's final verification, its last task. One problem per earlier task whose title or body merges, pushes, lands or
// promotes into a main branch, or deploys, promotes or releases to staging or production. Taking main into a feature
// branch ("merge main into the branch") is no problem, nor a sentence that says the work does not reach main. A writing
// check for the plan check (pb plan next --dry-run), never a stop. mainBranches: the branches main stands for (git-config's
// protected branches and the remote's default).
const escaped = (word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NEGATED = /\b(?:not|never|no|nothing|don't|doesn't|won't|without|until)\b/i;
const SHARED_ENV = /\b(?:deploy\w*|promot\w*|release\w*|roll\w*\s+out|ship\w*|push\w*)\b[^.;\n]{0,40}?\b(?:to|on|onto|into)\s+(?:the\s+)?(?:a\s+)?(?:staging|production|prod|shared\s+environment)\b/i;
const mainPattern = (mainBranches) => {
  const names = [...new Set(mainBranches.filter((name) => typeof name === "string" && name.trim() !== "").map((name) => escaped(name.trim())))];
  if (names.length === 0) return null;
  return new RegExp(`\\b(?:merg\\w*|push\\w*|land\\w*|promot\\w*|ship\\w*)\\b[^.;\\n]{0,40}?\\b(?:to|into|onto|on)\\s+(?:the\\s+)?\`?(?:[\\w.-]+\\/)?(?:${names.join("|")})\`?(?![\\w/-])`, "i");
};

// Whether a sentence of text matches the pattern with no negating word before the match.
const saysPlainly = (text, pattern) =>
  text.split(/[.;\n]+/).some((sentence) => {
    const match = pattern.exec(sentence);
    return match !== null && !NEGATED.test(sentence.slice(0, match.index));
  });

const PARITY_FIX =
  "nothing reaches main or a shared environment until the work is at feature parity with what main already does: keep it on its stacked branches, prove it with tests (contract tests, recorded responses or fakes for external services), and leave the one staging check to the plan's final task";

export function mainBeforeParityProblems(units, { mainBranches = ["main", "master"] } = {}) {
  const main = mainPattern(mainBranches);
  return units
    .flatMap((unit) => unit.tasks)
    .slice(0, -1)
    .flatMap(({ title, body }) => {
      const text = `${title}\n${body ?? ""}`;
      if (main !== null && saysPlainly(text, main)) return [`the task "${title}" merges into the main branch before the plan's final verification; ${PARITY_FIX}`];
      if (saysPlainly(text, SHARED_ENV)) return [`the task "${title}" deploys to a shared environment before the plan's final verification; ${PARITY_FIX}`];
      return [];
    });
}
