import { KEY_TOKEN } from "./keys.mjs";

// Lens map: validates contracts/lenses.json. Problems are plain strings, like validateStages.
const MODEL_ALIASES = ["sonnet", "opus"];

const KEY_RULE = 'does not fit the key rule (lowercase letters, digits, "-" or "_", at most 64)';
const CAPS = ["maxFindingsPerLens"];
const isPositiveInt = (n) => Number.isInteger(n) && n > 0;

// A refuting row must name its findings cap. Any cap a row does name, refuting or not, must be a positive integer, so a 0 cannot drop every finding.
function capProblems(row) {
  const refutes = row.refute !== undefined && row.refute !== "none";
  return CAPS.filter((cap) => (refutes || row[cap] !== undefined) && !isPositiveInt(row[cap])).map((cap) => `${row.row}: ${cap} must be a positive integer${refutes ? " (a refuting row needs it)" : ""}`);
}

// The fixes' limit is the one stall rule (STALL_AFTER in shared-node/limits.mjs), never a cap of the lens map: a second
// number could be exceeded, or disagree with what pb status shows.
function maxAttemptsProblems(contract) {
  return contract.maxAttempts === undefined ? [] : ["maxAttempts is retired: the fixes' limit is the one stall rule, STALL_AFTER in shared-node/limits.mjs"];
}

export function lensMapProblems(contract) {
  return [...maxAttemptsProblems(contract), ...contract.rows.flatMap((row) => {
    if (!Array.isArray(row.lenses)) return [`${row.row}: needs a lenses list`];
    if (row.wiresAll !== undefined && typeof row.wiresAll !== "boolean") return [`${row.row}: wiresAll must be a boolean`];
    return [...capProblems(row), ...row.lenses.flatMap((lens) => {
      if (!KEY_TOKEN.test(lens.name)) return [`${row.row}: lens ${lens.name} name ${KEY_RULE}`];
      if (typeof lens.model !== "string" || lens.model === "") return [`${row.row}: lens ${lens.name} has no model`];
      if (!MODEL_ALIASES.includes(lens.model)) return [`${row.row}: lens ${lens.name} model ${lens.model} is not a bare alias (${MODEL_ALIASES.join(" or ")})`];
      if (lens.needsCorpus !== undefined && typeof lens.needsCorpus !== "boolean") return [`${row.row}: lens ${lens.name} needsCorpus must be a boolean`];
      if (lens.brief !== undefined && (typeof lens.brief !== "string" || lens.brief === "")) return [`${row.row}: lens ${lens.name} brief must be a non-empty string`];
      if (lens.ignoreFields !== undefined && (!Array.isArray(lens.ignoreFields) || lens.ignoreFields.some((field) => typeof field !== "string" || field === ""))) return [`${row.row}: lens ${lens.name} ignoreFields must be a list of non-empty strings`];
      return [];
    })];
  })];
}
