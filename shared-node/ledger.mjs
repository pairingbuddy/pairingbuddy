// Per-task ledger: validated, SHA-signed JSON written under a lock file.
// Node built-ins only. Locking is synchronous.
import { createHash, randomBytes } from "node:crypto";
import {
  closeSync, existsSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync,
} from "node:fs";

export const LEDGER_VERSION = 1;
export const STALE_LOCK_MS = 30_000;
export const LOCK_TIMEOUT_MS = 5_000;
// A file's timestamp can run a tick ahead of Date.now(), so a fresh lock must not read as one from the future.
const FUTURE_SLACK_MS = 1_000;

const HEX64 = /^[0-9a-f]{64}$/;
// Shape only, so a well-shaped impossible date stays readable and the gate can treat it as expired.
const ISO_TIMESTAMP = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$/;
export const KINDS = ["code", "plan", "publish", "refresh"];
// Kinds whose taskType must equal the kind.
const PR_KINDS = ["publish", "refresh"];
// How a rolled-back fix group was kept: a fix commit, uncommitted work (red), a saved artifact with no git ref, or uncommitted work that repeated an approach already rolled back (repeated).
// check-red: pb's own review fix, reverted at a stage start because it left a check red (shared-node/check-red.mjs).
export const ROLLBACK_KINDS = ["commit", "red", "artifact", "repeated", "hook", "lint", "unjudged", "check-red"];

// The one predicate for a publish run: kind and taskType agree (the validator holds them to it), so either says it.
// A null ledger is no run open (a task end has just removed it): neither a publish run nor a refresh run.
export const isPublishRun = (ledger) => ledger?.kind === "publish";
export const isRefreshRun = (ledger) => ledger?.kind === "refresh";

// The ledger's "no owner" shape: a run nobody has claimed yet.
export const UNOWNED = { sessionId: null, lastSeen: null };

// How long ago the owner was last seen, in ms. A missing or unparseable lastSeen (null, for a claim not yet seen) counts as infinitely long ago.
export function ownerAgeMs(lastSeen) {
  const age = Date.now() - Date.parse(lastSeen);
  return Number.isNaN(age) ? Infinity : age;
}
// An owner seen within this span is presumed still working, so pb human adopt takes its run only with --force.
// shared-node/stranded.mjs keeps the same span, apart, since the mod cannot import this file.
export const ADOPT_RECENT_MS = 10 * 60_000;

// Whether the owner was seen within ADOPT_RECENT_MS.
export const seenRecently = (lastSeen) => ownerAgeMs(lastSeen) < ADOPT_RECENT_MS;
const TOP_KEYS = ["v", "seq", "sha", "kind", "taskType", "owner", "task", "plan", "configHash", "gitConfigHash", "policy", "stage", "stages", "gates", "tests", "commits", "checkRed", "humanCommits", "stopsCleared", "stageBest", "finalChecks", "retries", "spend", "stop", "needsHuman", "acceptances", "configAcceptances", "checkpoints", "lenses", "fixes", "voidedGates", "gateWaits", "permissionWaits", "stopWaits", "idleWaits", "stalls", "heldComment", "mergeReview", "defectRework", "sentBack", "guidance", "tree", "leftovers", "advice", "subjects"];

// A ledger the CLI reports as a refusal rather than a crash.
export class LedgerRefused extends Error {}
export class LedgerShaMismatch extends Error {}
// A ledger file that does not read: missing, not JSON, another version, or a record that fails validation.
export class LedgerUnreadable extends Error {}
export class NoHandEdit extends LedgerRefused {}

// ---------- canonical JSON and sha ----------

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

const isPlainObject = (v) => {
  if (v === null || typeof v !== "object") return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

// Throws unless the value survives JSON.stringify/JSON.parse unchanged: only null, booleans, strings,
// finite numbers, arrays and plain objects. Run before hashing so the sha always covers what lands on disk.
function assertJsonValue(value, where) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`${where} is a non-finite number (${value}), which JSON cannot hold`);
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) assertJsonValue(value[i], `${where}[${i}]`);
    return;
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) assertJsonValue(value[key], `${where}.${key}`);
    return;
  }
  throw new Error(`${where} is not a JSON value (${value === undefined ? "undefined" : Object.prototype.toString.call(value)})`);
}

function computeSha(ledger) {
  const { sha, ...content } = ledger;
  return createHash("sha256").update(canonical(content)).digest("hex");
}

// ---------- validation ----------

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isCount = (v) => Number.isInteger(v) && v >= 0;
const isString = (v) => typeof v === "string";
const isSha = (v) => isString(v) && HEX64.test(v);
const isNullableString = (v) => v === null || typeof v === "string";
const isNonEmptyString = (v) => typeof v === "string" && v !== "";
const isTimestamp = (v) => typeof v === "string" && ISO_TIMESTAMP.test(v);
const isNullableTimestamp = (v) => v === null || (typeof v === "string" && ISO_TIMESTAMP.test(v));
// A reviewer's doubt also names the stage it reviewed; a unit question G:publish asks names the task that raised it.
// Each optional field is checked on its own, so no mix of them is refused.
const DOUBT_OPTIONAL = { stage: isNonEmptyString, task: isNonEmptyString, options: (x) => Array.isArray(x) && x.every(isNonEmptyString) };
const isDoubt = (v) => isObject(v) && isNonEmptyString(v.step) && isNonEmptyString(v.ambiguity) && Object.entries(DOUBT_OPTIONAL).every(([key, test]) => v[key] === undefined || test(v[key]));
const isDoubts = (v) => Array.isArray(v) && v.length > 0 && v.every(isDoubt);

function checkObject(value, path, shape, errors, { closed = true, optional = [] } = {}) {
  if (!isObject(value)) {
    errors.push({ path, message: "must be an object" });
    return;
  }
  for (const [key, [test, message]] of Object.entries(shape)) {
    const child = path ? `${path}.${key}` : key;
    if (!Object.hasOwn(value, key)) {
      if (!optional.includes(key)) errors.push({ path: child, message: "is required" });
    } else if (!test(value[key])) errors.push({ path: child, message: `must be ${message}` });
  }
  if (closed) {
    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(shape, key)) errors.push({ path: path ? `${path}.${key}` : key, message: "is not allowed" });
    }
  }
}

function checkNullableObject(value, path, shape, errors, options) {
  if (value !== null) checkObject(value, path, shape, errors, options);
}

// One final check's result as the session recorded it with pb final-check: a live, paid or manual run it did itself.
const isFinalCheck = (x) => isObject(x) && isString(x.id) && x.id !== "" && ["pass", "fail", "not run"].includes(x.result) && isString(x.note) && isString(x.at);

// A turn a session with no human ended while the next step was its own to take, after the Stop hook told it again.
// A comment pb publish held back after an auto pass (cli/pb.mjs holdComment).
const isHeldComment = (x) => isObject(x) && ["url", "text", "file", "command"].every((key) => isNonEmptyString(x[key]));

const isStall = (x) => isObject(x) && isNonEmptyString(x.action) && isString(x.at) && isNonEmptyString(x.session) && (x.seq === undefined || Number.isInteger(x.seq));

const isRedStart = (x) => isObject(x) && isNonEmptyString(x.stage) && Number.isInteger(x.attempt) && isNonEmptyString(x.head) && isString(x.signature);
const isMend = (x) => isObject(x) && isNonEmptyString(x.stage) && Number.isInteger(x.attempt) && ["revert", "fix"].includes(x.action) && (x.commit === undefined || x.commit === null || isNonEmptyString(x.commit)) && (x.revert === undefined || isNonEmptyString(x.revert));
const isCheckRed = (x) => isObject(x)
  && (x.greenAt === undefined || (isObject(x.greenAt) && Object.values(x.greenAt).every(isNonEmptyString)))
  && (x.starts === undefined || (Array.isArray(x.starts) && x.starts.every(isRedStart)))
  && (x.mends === undefined || (Array.isArray(x.mends) && x.mends.every(isMend)));

// A stage that sent the run back to the stage before it: from, to, the seq of the write that did it, and what it left open.
const isResume = (x) => isObject(x) && isNonEmptyString(x.taskType) && isString(x.task);
const isSentBack = (x) => isObject(x) && isNonEmptyString(x.from) && isNonEmptyString(x.to) && Number.isInteger(x.seq) && (x.open === undefined || isCount(x.open)) && (x.resume === undefined || isResume(x.resume));
const isCounts = (x) => isObject(x) && Object.values(x).every(isCount);

// The keys of the entries checked above as a whole: any other key is reported by its path, as checkObject reports one, so the
// check stays as strict as the schema and upgradeLedger drops the key from state an earlier pb wrote.
// The checkRed list rows are built, not written out: tests/js/retry-caps.test.mjs greps every source line, comments too, for
// the retired once-only markers, and one of them reads the same as the dotted path of the mends list.
const ENTRY_KEYS = [
  ["needsHuman.doubts.*", ["step", "ambiguity", ...Object.keys(DOUBT_OPTIONAL)]], ["heldComment", ["url", "text", "file", "command"]], ["mergeReview", ["asked", "at"]], ["defectRework", ["asked", "at"]],
  ["stalls.*", ["action", "at", "session", "seq"]], ["checkRed", ["greenAt", "starts", "mends"]],
  ...Object.entries({ starts: ["stage", "attempt", "head", "signature"], mends: ["stage", "attempt", "action", "commit", "revert"] }).map(([list, keys]) => [`checkRed.${list}.*`, keys]),
  ["sentBack.*", ["from", "to", "seq", "open", "resume"]], ["sentBack.*.resume", ["taskType", "task"]],
  ["finalChecks.*", ["id", "result", "task", "why", "person", "live", "description", "command", "note", "at"]],
  ["leftovers.*", ["stage", "attempt", "from", "ref", "paths", "seq"]],
  ["advice.*", ["stage", "attempt", "step", "item", "text", "seq"]], ["subjects.*", ["stage", "attempt", "pieces", "head"]], ["tree", ["at", "written"]],
  ["needsHuman.shown", ["headSha", "changeId", "base", "target"]], ["needsHuman.question", ["question", "header", "options", "multiSelect"]], ["needsHuman.question.options.*", ["label", "description"]],
  ["stopWaits.*", ["askedAt", "answeredAt"]], ["idleWaits.*", ["askedAt", "answeredAt"]], ["fixes.rollbacks.*.removed", ["ref", "paths"]],
];
function checkEntryKeys(value, [first, ...rest], at, keys, errors) {
  if (first === undefined) {
    if (isObject(value)) for (const key of Object.keys(value)) if (!keys.includes(key)) errors.push({ path: `${at}.${key}`, message: "is not allowed" });
    return;
  }
  const children = first !== "*" ? [[first, value?.[first]]] : Array.isArray(value) ? value.map((child, i) => [String(i), child]) : [];
  for (const [key, child] of children) checkEntryKeys(child, rest, at ? `${at}.${key}` : key, keys, errors);
}

const OPTIONAL_KEYS = ["humanCommits", "stopsCleared", "stageBest", "finalChecks", "acceptances", "configAcceptances", "checkpoints", "runId", "gitConfigHash", "lenses", "fixes", "voidedGates", "gateWaits", "permissionWaits", "stopWaits", "idleWaits", "stalls", "heldComment", "mergeReview", "defectRework", "sentBack", "guidance", "tree", "leftovers", "advice", "subjects", "checkRed"];

export function validateLedger(ledger) {
  const errors = [];
  checkObject(ledger, "", {
    v: [(x) => x === LEDGER_VERSION, `${LEDGER_VERSION}`],
    seq: [isCount, "a non-negative integer"],
    sha: [isSha, "64 lowercase hex characters"],
    kind: [(x) => KINDS.includes(x), `one of ${KINDS.join(", ")}`],
    taskType: [isNullableString, "a string or null"],
    owner: [() => true, ""],
    task: [isString, "a string"],
    plan: [() => true, ""],
    configHash: [isSha, "64 lowercase hex characters"],
    gitConfigHash: [isSha, "64 lowercase hex characters"],
    policy: [() => true, ""],
    stage: [() => true, ""],
    stages: [Array.isArray, "an array"],
    gates: [isObject, "an object"],
    tests: [isObject, "an object"],
    commits: [(x) => Array.isArray(x) && x.every(isString), "an array of strings"],
    humanCommits: [(x) => Array.isArray(x) && x.every(isString), "an array of strings"],
    stopsCleared: [isCounts, "an object of counts per stage"],
    stageBest: [isCounts, "an object of counts per stage"],
    finalChecks: [(x) => Array.isArray(x) && x.every(isFinalCheck), "an array of { id, result pass|fail|not run, note, at }"],
    retries: [isObject, "an object"],
    spend: [() => true, ""],
    stop: [() => true, ""],
    needsHuman: [() => true, ""],
    acceptances: [Array.isArray, "an array"],
    configAcceptances: [Array.isArray, "an array"],
    checkpoints: [Array.isArray, "an array"],
    lenses: [isObject, "an object"], // pb stage finish writes "safety-net" (counts and lens names, no finding content); the schema documents it
    fixes: [isObject, "an object"],
    voidedGates: [Array.isArray, "an array"],
    gateWaits: [Array.isArray, "an array"],
    permissionWaits: [Array.isArray, "an array"],
    stopWaits: [Array.isArray, "an array"],
    idleWaits: [Array.isArray, "an array"],
    stalls: [(x) => Array.isArray(x) && x.every(isStall), "an array of { action, at, session, seq? }"],
    heldComment: [isHeldComment, "{ url, text, file, command }, each a non-empty string"],
    // The human picked "review first" at G:publish (gates.mjs REVIEW_FIRST_LABEL): pb reviews the files resolved by hand first.
    mergeReview: [(x) => isObject(x) && x.asked === "human" && isNonEmptyString(x.at), "{ asked: \"human\", at }"],
    defectRework: [(x) => isObject(x) && x.asked === "human" && isNonEmptyString(x.at), "{ asked: \"human\", at }"],
    sentBack: [(x) => Array.isArray(x) && x.every(isSentBack), "an array of { from, to, seq }"],
    runId: [(x) => isString(x) && x !== "", "a non-empty string"],
    guidance: [isObject, "an object"],
    // The dirty paths the run accounts as no step's change, with their blobs (shared-node/leftovers.mjs); at null: too many to keep.
    tree: [(x) => isObject(x) && (x.at === null || (isObject(x.at) && Object.values(x.at).every(isNonEmptyString))) && (x.written === undefined || (Array.isArray(x.written) && x.written.every(isNonEmptyString))), "{ at: null or an object of path to blob, written: optional list of paths }"],
    // What an attempt's clean start put away (shared-node/attempt-start.mjs); entries from before it name the given-up keys (from).
    leftovers: [(x) => Array.isArray(x) && x.every((entry) => isObject(entry) && isNonEmptyString(entry.ref) && Array.isArray(entry.paths) && entry.paths.every(isString) && Number.isInteger(entry.seq)
      && ((isNonEmptyString(entry.stage) && Number.isInteger(entry.attempt)) || (Array.isArray(entry.from) && entry.from.every(isString)))), "an array of { stage, attempt, ref, paths, seq }"],
    // What a check inside a step said on the step's last try, recorded instead of refused (docs/design/strict-at-the-edges.md).
    advice: [(x) => Array.isArray(x) && x.every((entry) => isObject(entry) && isNonEmptyString(entry.stage) && Number.isInteger(entry.attempt) && isNonEmptyString(entry.step) && (entry.item === null || isString(entry.item)) && isString(entry.text) && Number.isInteger(entry.seq)), "an array of { stage, attempt, step, item, text, seq }"],
    // The subject pieces each stage attempt's review read (pb snapshot), from which every surface rebuilds its coverage record.
    // Checks red at a stage's start (shared-node/check-red.mjs): where each check last passed, and each red start.
    checkRed: [isCheckRed, "{ greenAt: run key to HEAD, starts: [{ stage, attempt, head, signature }], mends: [{ stage, attempt, action revert|fix, commit?, revert? }] }"],
    subjects: [(x) => Array.isArray(x) && x.every((entry) => isObject(entry) && isNonEmptyString(entry.stage) && Number.isInteger(entry.attempt) && Array.isArray(entry.pieces) && entry.pieces.every(isString)), "an array of { stage, attempt, pieces }"],
  }, errors, { optional: OPTIONAL_KEYS });
  if (!isObject(ledger)) return { valid: false, errors };

  for (const key of TOP_KEYS) {
    if (!Object.hasOwn(ledger, key)) continue;
    switch (key) {
      case "owner":
        // owner.process (shared-node/stranded.mjs OWNER_PROCESS_VERSION) is optional, so an older record still reads; its fields
        // are the rule's to read, so a later version's record is accepted here too.
        checkObject(ledger.owner, "owner", { sessionId: [isNullableString, "a string or null"], lastSeen: [isNullableString, "a string or null"], process: [(x) => isObject(x) && Number.isInteger(x.v) && x.v >= 1, "an object with a whole-number version v"] }, errors, { optional: ["process"] });
        break;
      case "plan":
        checkObject(ledger.plan, "plan", { path: [isString, "a string"], title: [isString, "a string"] }, errors);
        break;
      case "policy":
        checkObject(ledger.policy, "policy", { mode: [isString, "a string"], source: [isString, "a string"] }, errors);
        break;
      case "stage":
        checkObject(ledger.stage, "stage", {
          name: [isString, "a string"], status: [isString, "a string"], runId: [isNullableString, "a string or null"], attempt: [isCount, "a non-negative integer"],
          startedAt: [isNullableTimestamp, "an ISO 8601 timestamp or null"], transcriptDir: [isNullableString, "a string or null"], scriptHash: [isNullableString, "a string or null"],
          // What fed the stage at its start (shared-node/stage-inputs.mjs): fingerprints, null for a part that did not read.
          inputs: [(x) => isObject(x) && Object.values(x).every(isNullableString), "an object of fingerprint strings or nulls"],
        }, errors, { optional: ["startedAt", "transcriptDir", "scriptHash", "inputs"] });
        break;
      case "stages":
        if (Array.isArray(ledger.stages)) {
          ledger.stages.forEach((s, i) => checkObject(s, `stages.${i}`, { name: [isString, "a string"], status: [isString, "a string"] }, errors, { closed: false }));
        }
        break;
      case "spend":
        checkObject(ledger.spend, "spend", { agents: [isCount, "a non-negative integer"], tokens: [isCount, "a non-negative integer"] }, errors, { closed: false });
        break;
      case "stop":
        checkNullableObject(ledger.stop, "stop", { reason: [isNonEmptyString, "a non-empty string"], seq: [isCount, "a non-negative integer"], code: [isNonEmptyString, "a non-empty string"], why: [isNonEmptyString, "a non-empty string"], detail: [isNonEmptyString, "a non-empty string"], options: [(x) => Array.isArray(x) && x.every(isNonEmptyString), "an array of non-empty strings"], output: [(x) => typeof x === "string", "a string"], failing: [(x) => Array.isArray(x) && x.every(isNonEmptyString), "an array of non-empty strings"], tried: [isNonEmptyString, "a non-empty string"], items: [(x) => Array.isArray(x) && x.every(isNonEmptyString), "an array of non-empty strings"], noun: [isNonEmptyString, "a non-empty string"], inputs: [isObject, "an object"] }, errors, { optional: ["why", "detail", "options", "output", "failing", "tried", "items", "noun", "inputs"] });
        break;
      case "needsHuman":
        checkNullableObject(ledger.needsHuman, "needsHuman", { gate: [isNonEmptyString, "a non-empty string"], reason: [isString, "a string"], seq: [isCount, "a non-negative integer"], askedAt: [isTimestamp, "an ISO 8601 timestamp"], shown: [isObject, "an object"], question: [isObject, "an object"], doubts: [isDoubts, "a non-empty array of { step, ambiguity } non-empty strings"], fix: [isNonEmptyString, "a non-empty string"], wait: [isNonEmptyString, "a non-empty string"] }, errors, { optional: ["askedAt", "shown", "question", "doubts", "fix", "wait"] });
        break;
      case "fixes":
        checkObject(ledger.fixes, "fixes", { rollbacks: [Array.isArray, "an array"], hookRefusals: [Array.isArray, "an array"], untrackedAtStart: [isObject, "an object"], capped: [Array.isArray, "an array"] }, errors, { optional: ["hookRefusals", "untrackedAtStart", "capped"] });
        if (isObject(ledger.fixes) && Array.isArray(ledger.fixes.capped)) {
          ledger.fixes.capped.forEach((c, i) => checkObject(c, `fixes.capped.${i}`, { stage: [isNonEmptyString, "a non-empty string"], attempt: [isCount, "a non-negative integer"], reason: [isNonEmptyString, "a non-empty string"] }, errors));
        }
        if (isObject(ledger.fixes) && isObject(ledger.fixes.untrackedAtStart)) {
          checkObject(ledger.fixes.untrackedAtStart, "fixes.untrackedAtStart", { stage: [isNonEmptyString, "a non-empty string"], attempt: [isCount, "a non-negative integer"], paths: [(x) => Array.isArray(x) && x.every(isNonEmptyString), "an array of non-empty strings"] }, errors);
        }
        if (isObject(ledger.fixes) && Array.isArray(ledger.fixes.hookRefusals)) {
          ledger.fixes.hookRefusals.forEach((r, i) => checkObject(r, `fixes.hookRefusals.${i}`, { key: [isNonEmptyString, "a non-empty string"], output: [isString, "a string"], source: [(v) => v === "hook" || v === "return", "hook or return"] }, errors, { optional: ["source"] }));
        }
        if (isObject(ledger.fixes) && Array.isArray(ledger.fixes.rollbacks)) {
          ledger.fixes.rollbacks.forEach((r, i) => checkObject(r, `fixes.rollbacks.${i}`, {
            key: [isNonEmptyString, "a non-empty string"], kind: [(x) => ROLLBACK_KINDS.includes(x), `one of ${ROLLBACK_KINDS.join(", ")}`],
            ref: [isNullableString, "a string or null"], sha: [isNullableString, "a string or null"], base: [isNullableString, "a string or null"],
            removed: [(x) => isObject(x) && isNonEmptyString(x.ref) && Array.isArray(x.paths) && x.paths.length > 0 && x.paths.every(isNonEmptyString), "an object with a ref and a non-empty array of paths"],
          }, errors, { optional: ["removed"] }));
        }
        break;
      case "voidedGates":
        if (Array.isArray(ledger.voidedGates)) {
          ledger.voidedGates.forEach((v, i) => {
            checkObject(v, `voidedGates.${i}`, { gate: [isNonEmptyString, "a non-empty string"], record: [isObject, "an object"], reason: [isString, "a string"], withdrawn: [isObject, "an object"] }, errors, { optional: ["withdrawn"] });
            if (isObject(v?.withdrawn)) checkObject(v.withdrawn, `voidedGates.${i}.withdrawn`, { by: [isString, "a string"], at: [isString, "a string"], headSha: [(x) => x === null || isString(x), "a string or null"] }, errors);
          });
        }
        break;
      case "gateWaits":
        if (Array.isArray(ledger.gateWaits)) {
          ledger.gateWaits.forEach((w, i) => checkObject(w, `gateWaits.${i}`, {
            gate: [isNonEmptyString, "a non-empty string"], askedAt: [isTimestamp, "an ISO 8601 timestamp"], answeredAt: [isTimestamp, "an ISO 8601 timestamp"],
          }, errors));
        }
        break;
      case "permissionWaits":
        if (Array.isArray(ledger.permissionWaits)) {
          ledger.permissionWaits.forEach((w, i) => checkObject(w, `permissionWaits.${i}`, {
            askedAt: [isTimestamp, "an ISO 8601 timestamp"], seq: [isCount, "a non-negative integer"], tool: [isNonEmptyString, "a non-empty string"], answeredAt: [isTimestamp, "an ISO 8601 timestamp"],
          }, errors, { optional: ["tool", "answeredAt"] }));
        }
        break;
      case "acceptances":
        if (Array.isArray(ledger.acceptances)) {
          ledger.acceptances.forEach((a, i) => checkObject(a, `acceptances.${i}`, {
            oldSha: [isSha, "64 lowercase hex characters"], newSha: [isSha, "64 lowercase hex characters"], seq: [isCount, "a non-negative integer"],
          }, errors));
        }
        break;
      case "guidance":
        checkObject(ledger.guidance, "guidance", {
          mode: [(x) => x === "auto" || x === "human", "auto or human"], kept: [isCount, "a non-negative integer"], dropped: [isCount, "a non-negative integer"],
        }, errors);
        break;
      case "configAcceptances":
        if (Array.isArray(ledger.configAcceptances)) {
          ledger.configAcceptances.forEach((a, i) => checkObject(a, `configAcceptances.${i}`, {
            oldHash: [isSha, "64 lowercase hex characters"], newHash: [isSha, "64 lowercase hex characters"], seq: [isCount, "a non-negative integer"],
          }, errors));
        }
        break;
      default:
        break;
    }
  }
  for (const [path, keys] of ENTRY_KEYS) checkEntryKeys(ledger, path.split("."), "", keys, errors);
  if (Object.hasOwn(ledger, "kind") && Object.hasOwn(ledger, "taskType")) {
    const mismatchedKind = PR_KINDS.find((kind) => (ledger.kind === kind) !== (ledger.taskType === kind));
    if (mismatchedKind) errors.push({ path: "taskType", message: `must be "${mismatchedKind}" exactly when kind is "${mismatchedKind}"` });
  }
  return { valid: errors.length === 0, errors };
}

function describeErrors(errors) {
  return errors.map((e) => `${e.path || "(root)"} ${e.message}`).join("; ");
}

// ---------- locking ----------
// The lock file holds a unique owner token. A stale lock is removed only by the one waiter that holds
// the exclusive `<lock>.takeover` guard, and only after re-checking under that guard that it is still
// stale. A holder confirms it still owns the lock right before the final rename and releases only a
// lock that still holds its token.

class LockLost extends Error {}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function ageMs(path) {
  try {
    return Date.now() - statSync(path).mtimeMs;
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

// A lock from the future never ages, so it counts as stale: clock skew or a touch must not wedge a run.
const isStale = (age, staleMs) => age !== null && (age > staleMs || age < -FUTURE_SLACK_MS);

function readTextOrNull(path) {
  try {
    return readFileSync(path, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

function unlinkQuietly(path) {
  try {
    unlinkSync(path);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
}

const newToken = () => `${process.pid}.${randomBytes(8).toString("hex")}`;

function createOwned(path, token) {
  const fd = openSync(path, "wx");
  try {
    writeFileSync(fd, token);
  } finally {
    closeSync(fd);
  }
}

function removeIfOwned(path, token) {
  if (readTextOrNull(path) === token) unlinkQuietly(path);
}

// Returns true when something changed and the caller should retry at once.
function clearStaleLock(lock, staleMs) {
  const guard = `${lock}.takeover`;
  const token = newToken();
  try {
    createOwned(guard, token);
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
    if (isStale(ageMs(guard), staleMs)) {
      unlinkQuietly(guard);
      return true;
    }
    return false;
  }
  try {
    if (isStale(ageMs(lock), staleMs)) unlinkQuietly(lock);
    return true;
  } finally {
    removeIfOwned(guard, token);
  }
}

function acquireLock(lock, token, { staleMs, timeoutMs, deadline }) {
  for (;;) {
    try {
      createOwned(lock, token);
      return;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
    const age = ageMs(lock);
    if (age === null) continue;
    if (isStale(age, staleMs) && clearStaleLock(lock, staleMs)) continue;
    if (Date.now() >= deadline) {
      throw new Error(`could not take the ledger lock ${lock} within ${timeoutMs}ms (held by a live writer)`);
    }
    sleepSync(5 + Math.floor(Math.random() * 15));
  }
}

// body(assertOwned) runs under the lock. If it finds the lock was lost it throws LockLost through
// assertOwned; the whole body is then retried within the original timeout.
function withLock(path, opts, body) {
  const lock = `${path}.lock`;
  const staleMs = opts.staleMs ?? STALE_LOCK_MS;
  const timeoutMs = opts.timeoutMs ?? LOCK_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const token = newToken();
    acquireLock(lock, token, { staleMs, timeoutMs, deadline });
    try {
      return body(() => {
        if (readTextOrNull(lock) !== token) throw new LockLost();
      });
    } catch (e) {
      if (!(e instanceof LockLost)) throw e;
    } finally {
      removeIfOwned(lock, token);
    }
  }
}

// ---------- read and write ----------

function parseLedgerFile(path) {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch (e) {
    throw new LedgerUnreadable(`cannot read ledger ${path}: ${e.code ?? e.message}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new LedgerUnreadable(`ledger ${path} is not valid JSON`);
  }
}

export function readLedger(path) {
  const ledger = parseLedgerFile(path);
  if (!isObject(ledger) || ledger.v !== LEDGER_VERSION) {
    throw new LedgerUnreadable(`ledger ${path} has unsupported version ${JSON.stringify(isObject(ledger) ? ledger.v : undefined)} (expected ${LEDGER_VERSION})`);
  }
  try {
    assertJsonValue(ledger, "ledger");
  } catch (e) {
    throw new LedgerUnreadable(`ledger ${path} is invalid: ${e.message}`);
  }
  if (ledger.sha !== computeSha(ledger)) {
    throw new LedgerShaMismatch(`ledger ${path} sha mismatch: the file was edited outside deterministic code`);
  }
  return upgradeLedger(ledger, path);
}

// State an earlier pb wrote always reads: the one upgrade point every read goes through, so the next write keeps the result.
// A field this pb does not know is dropped. An optional field this pb cannot read is dropped too and kept as advice, so pb
// goes on without it. Only a required field that does not read still refuses.
function upgradeLedger(ledger, path) {
  const upgraded = structuredClone(ledger);
  const notes = [];
  for (const { path: at, message } of validateLedger(ledger).errors) {
    const keys = at.split(".");
    if (message === "is not allowed") {
      const last = keys.pop();
      delete keys.reduce((node, key) => node?.[key], upgraded)?.[last];
    } else if (OPTIONAL_KEYS.includes(keys[0]) && Object.hasOwn(upgraded, keys[0])) {
      delete upgraded[keys[0]];
      notes.push(`${at} ${message}`);
    }
  }
  const { valid, errors } = validateLedger(upgraded);
  if (!valid) throw new LedgerUnreadable(`ledger ${path} is invalid: ${describeErrors(errors)}`);
  if (notes.length === 0) return upgraded;
  const note = (text) => ({ stage: upgraded.stage.name || "read", attempt: upgraded.stage.attempt, step: "read", item: null, text: `An earlier pb wrote ${text}; pb went on without it`, seq: upgraded.seq });
  return { ...upgraded, advice: [...(upgraded.advice ?? []), ...notes.map(note)] };
}

// Writes `ledger` as the successor of the disk ledger (diskSeq, 0 when there is none).
function writeLocked(path, ledger, diskSeq, assertOwned) {
  try {
    assertJsonValue(ledger, "ledger");
  } catch (e) {
    throw new Error(`refusing to write ledger ${path}: ${e.message}`);
  }
  const checked = validateLedger(ledger);
  if (!checked.valid) throw new Error(`refusing to write invalid ledger ${path}: ${describeErrors(checked.errors)}`);
  if (ledger.seq !== diskSeq) {
    throw new Error(`refusing to write ledger ${path}: stale seq ${ledger.seq}, the file is at seq ${diskSeq}`);
  }
  const next = { ...ledger, seq: diskSeq + 1 };
  next.sha = computeSha(next);
  const temp = `${path}.tmp.${process.pid}.${randomBytes(6).toString("hex")}`;
  try {
    writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`);
    assertOwned();
    renameSync(temp, path);
  } catch (e) {
    unlinkQuietly(temp);
    throw e;
  }
  return next;
}

// Writes without reading first: a new file (input seq 0), or the successor of the ledger on disk.
// The disk ledger must pass its sha, and the input seq must equal the disk seq, so a stale copy or a
// hand edit cannot be re-signed. Prefer updateLedger, which reads under the lock.
export function writeLedger(path, ledger, opts = {}) {
  return withLock(path, opts, (assertOwned) => {
    const diskSeq = existsSync(path) ? readLedger(path).seq : 0;
    return writeLocked(path, ledger, diskSeq, assertOwned);
  });
}

// A stopped run does no work, so its stop is a wait, kept in stopWaits as a question's is in gateWaits: the write that sets
// a stop opens one, and the write that lifts it closes it. Every verb and hook writes through here, so no stop is missed.
export function withStopWaits(after, now = new Date().toISOString()) {
  const waits = Array.isArray(after.stopWaits) ? after.stopWaits : [];
  const openAt = waits.findLastIndex((wait) => wait?.answeredAt === undefined);
  if (after.stop !== null && after.stop !== undefined && openAt === -1) return { ...after, stopWaits: [...waits, { askedAt: now }] };
  if ((after.stop === null || after.stop === undefined) && openAt !== -1) return { ...after, stopWaits: waits.map((wait, i) => (i === openAt ? { ...wait, answeredAt: now } : wait)) };
  return after;
}

// Every step, test run, checkpoint and owner's tool call writes the ledger, so an hour with no write ran nothing: a night, a
// closed session, a stop or a question no stamp kept (a ledger written before stopWaits). The write that ends such a gap
// keeps it in idleWaits, from the last write to this one, and SPENT and the report leave it out as they do a stop.
export const IDLE_MS = 60 * 60_000;

export function withIdleWaits(after, lastWriteMs, nowMs = Date.now()) {
  if (!(nowMs - lastWriteMs > IDLE_MS)) return after;
  const waits = Array.isArray(after.idleWaits) ? after.idleWaits : [];
  return { ...after, idleWaits: [...waits, { askedAt: new Date(lastWriteMs).toISOString(), answeredAt: new Date(nowMs).toISOString() }] };
}

export function updateLedger(path, fn, opts = {}) {
  return withLock(path, opts, (assertOwned) => {
    const disk = readLedger(path);
    const diskSeq = disk.seq;
    return writeLocked(path, withIdleWaits(withStopWaits(fn(disk)), statSync(path).mtimeMs), diskSeq, assertOwned);
  });
}

function readEdited(path) {
  try {
    const ledger = parseLedgerFile(path);
    assertJsonValue(ledger, "ledger");
    const { valid, errors } = validateLedger(ledger);
    if (!valid) throw new Error(`ledger ${path} is invalid: ${describeErrors(errors)}`);
    return ledger;
  } catch (e) {
    throw new LedgerRefused(`${e.message}. Only a well-formed ledger can be accepted: fix the file by hand first`);
  }
}

// Re-signs a hand-edited ledger and records that it did. The ledger's own sha covers the acceptance, so
// newSha cannot be that sha: it is the sha of the content as edited, before the acceptance went in.
export function acceptLedger(path, opts = {}) {
  return withLock(path, opts, (assertOwned) => {
    const edited = readEdited(path);
    const newSha = computeSha(edited);
    if (edited.sha === newSha) throw new NoHandEdit(`ledger ${path} has no sha mismatch, so there is nothing to accept`);
    const acceptance = { oldSha: edited.sha, newSha, seq: edited.seq + 1 };
    const acceptances = [...(edited.acceptances ?? []), acceptance];
    writeLocked(path, { ...edited, acceptances }, edited.seq, assertOwned);
    return acceptance;
  });
}
