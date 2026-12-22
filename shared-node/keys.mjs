// Stage keys: <stage>.<role>.<item>.r<round>.a<attempt>
// No imports, no Node APIs. Each export sits alone at the start of a line
// (`export function ...`) so a bundler can inline this file by stripping `export `.

// A key is a file name in artifacts/, so a part never starts with a dash.
export const KEY_TOKEN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const KEY_TEXT = /^([a-z0-9][a-z0-9_-]{0,63})\.([a-z0-9][a-z0-9_-]{0,63})\.(-|[a-z0-9][a-z0-9_-]{0,63})\.r([1-9]\d*)\.a([1-9]\d*)$/;

// A finding id is <lens slug>-<n>. labels.mjs and refuter-verdict.schema.json hold the same pattern.
const FINDING_ID = /^(?=.{1,64}$)[a-z0-9]+(?:-[a-z0-9]+)*-[1-9]\d*$/;

// A fix group id is g<n>. labels.mjs holds the same pattern.
const FIX_GROUP = /^g[1-9]\d*$/;
const FIX_GROUP_ROLES = ["fix", "course-checker"];

// The item of a stage's first call, which reads the args it runs on from pb (workflows-src/shared/stage-steps.mjs pbStart):
// the runner-return hook answers it from pb's own records.
export const STAGE_ARGS_ITEM = "args";

// D8: round 1 is the lens round, and fix attempt n is round n+1.
const LENS_ROUND = 1;

function requireKeyToken(name, value) {
  if (typeof value !== "string" || !KEY_TOKEN.test(value)) {
    throw new Error(`key ${name} must be a non-empty string of at most 64 lowercase letters, digits, "-" or "_", starting with a letter or digit: ${JSON.stringify(value)}`);
  }
  return value;
}

function requireKeyPositiveInt(name, value) {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`key ${name} must be a positive integer: ${JSON.stringify(value)}`);
  }
  return value;
}

function requireKeyRoleRules({ role, item, round }) {
  if (role === "refuter" && !isFindingId(item)) {
    throw new Error(`key refuter item must be the finding id it attacks: ${JSON.stringify(item)}`);
  }
  if (FIX_GROUP_ROLES.includes(role)) {
    if (!isFixGroupId(item)) {
      throw new Error(`key ${role} item must be its fix group id (g1, g2, ...): ${JSON.stringify(item)}`);
    }
    if (round === LENS_ROUND) {
      throw new Error(`key ${role} round must be a fix attempt's round, never the lens round: ${round}`);
    }
  }
}

function isFixGroupId(text) {
  return FIX_GROUP.test(text);
}

export function isFindingId(text) {
  return typeof text === "string" && FINDING_ID.test(text);
}

export function lensSlug(name) {
  if (typeof name !== "string") throw new Error(`lens name must be a string: ${JSON.stringify(name)}`);
  return requireKeyToken("lens", name.trim().toLowerCase().replace(/\s+/g, "-"));
}

export function buildFindingId({ lens, index }) {
  const id = `${lensSlug(lens)}-${requireKeyPositiveInt("finding index", index)}`;
  if (!isFindingId(id)) throw new Error(`key finding id must be a lens slug and a position, at most 64 characters: ${JSON.stringify(id)}`);
  return id;
}

export function fixAttemptRound(attempt) {
  return LENS_ROUND + requireKeyPositiveInt("fix attempt", attempt);
}

export function buildKey({ stage, role, item, round, attempt }) {
  const itemText = item === null || item === undefined || item === "-" ? "-" : requireKeyToken("item", item);
  const parts = [
    requireKeyToken("stage", stage),
    requireKeyToken("role", role),
    itemText,
    `r${requireKeyPositiveInt("round", round)}`,
    `a${requireKeyPositiveInt("attempt", attempt)}`,
  ];
  requireKeyRoleRules({ role, item, round });
  return parts.join(".");
}

export function parseKey(text) {
  const match = KEY_TEXT.exec(String(text));
  if (!match) throw new Error(`malformed key: ${JSON.stringify(text)}`);
  const [, stage, role, item, round, attempt] = match;
  const parts = { stage, role, item: item === "-" ? null : item, round: Number(round), attempt: Number(attempt) };
  requireKeyRoleRules(parts);
  return parts;
}
