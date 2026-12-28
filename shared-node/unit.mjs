// Pure rules for a unit (D19): the branch name from the template and the shape of run/unit.json.
import { suiteSummary } from "./full-suite.mjs";

export class UnitRefused extends Error {}

// Fills {type} and {slug}; an unknown placeholder is refused by name.
export function renderBranch(template, values) {
  return template.replace(/\{(\w+)\}/g, (_, name) => {
    if (!Object.hasOwn(values, name)) throw new UnitRefused(`branch_template has unknown placeholder {${name}}`);
    return values[name];
  });
}

export function newUnit({ branch, base, baseSha, configHash, gitConfigHash }) {
  return { unit: null, plan: null, tracer: null, branch, base, baseSha, configHash, gitConfigHash, tasks: [], commits: [] };
}

// The D19 record of one finished task; spend is not measured yet, so it starts empty.
// The title is the plan box label when the task came from a plan, so publish evidence and
// `pb plan next` can match it; otherwise it is the run's task text. fromReview and endedAt keep the task's place in a row
// of rework rounds (shared-node/rework-limits.mjs). finalChecks: the checks its scenarios named, which the publish
// run runs before the draft or lists for a person (pb final-check run); left out when there are none.
export function newTaskRecord({ ledger, headSha, lessons, family = null, finalChecks = [], fromReview = false, endedAt = new Date().toISOString() }) {
  const gateSources = Object.fromEntries(Object.entries(ledger.gates).map(([gate, entry]) => [gate, entry.source]));
  return {
    title: ledger.plan?.title || ledger.task,
    taskType: ledger.taskType ?? null,
    stages: ledger.stages.map((stage) => stage.name),
    gateSources,
    lenses: ledger.lenses,
    headSha,
    reportSummary: null,
    blocking: [],
    attempts: Object.fromEntries(ledger.stages.map((stage) => [stage.name, stage.attempt])),
    lessons,
    spend: null,
    fullSuite: suiteSummary(ledger.tests?.full),
    family,
    ...(finalChecks.length > 0 ? { finalChecks } : {}),
    fromReview,
    endedAt,
  };
}

// The unit's own commits past baseSha. A fix unit that took its PR's base in by a merge has the base's commits past its
// PR head too, so its base tip (fixBase) is left out; after a rebase fixBase is under baseSha and leaves nothing out.
// The unit's own range: past its base, and past what each ref pb unit merge brought in (refMerges), so that ref's commits
// are never read as the unit's own or a human's.
export const ownRange = (baseSha, fixBase, refMerges = []) => [`${baseSha}..HEAD`, ...(typeof fixBase === "string" ? [`^${fixBase}`] : []), ...refShas(refMerges).map((sha) => `^${sha}^2`)];
export const refShas = (refMerges) => (Array.isArray(refMerges) ? refMerges : []).map(({ sha }) => sha).filter((sha) => typeof sha === "string" && sha !== "");
